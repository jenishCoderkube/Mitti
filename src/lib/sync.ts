import {
  downloadMittiMedia,
  fetchMittiActions,
  fetchMittiInspectionDetails,
  fetchMittiInspectionsFeed,
  fetchMittiIssues,
  fetchMittiSites,
  parseMittiInspection,
} from "./mitti";
import { getEnvStatus, getSupabaseAdmin } from "./supabase";

export interface SyncSummary {
  status: "success" | "partial" | "failed";
  sitesSynced: number;
  inspectionsSynced: number;
  mediaSynced: number;
  issuesSynced: number;
  warnings: string[];
  error?: string;
}

function getFileExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("pdf")) return "pdf";
  if (lower.includes("mp4")) return "mp4";
  return "jpg";
}

function asString(val: unknown): string | null {
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

/**
 * Syncs Mitti sites, inspections, media files, and actions/issues into Supabase.
 * Can run a bulk sync (limit inspections) or single-inspection sync (e.g. from webhook).
 */
export async function runMittiSync(options: {
  triggerType: "manual" | "webhook";
  limit?: number;
  completedOnly?: boolean;
  inspectionId?: string;
}): Promise<SyncSummary> {
  const supabase = getSupabaseAdmin();
  const { mediaBucket } = getEnvStatus();
  const warnings: string[] = [];

  let sitesSynced = 0;
  let inspectionsSynced = 0;
  let mediaSynced = 0;
  let issuesSynced = 0;

  try {
    // 1. Sync Sites (skip full feed on single-inspection webhook)
    if (!options.inspectionId) {
      const rawSites = await fetchMittiSites();
      if (rawSites.length > 0) {
        const siteRows = rawSites
          .map((s) => {
            const id = asString(s.id) || asString(s.site_id);
            if (!id) return null;
            return {
              id,
              name: asString(s.name) || asString(s.site_name) || "Unnamed Site",
              parent_id: asString(s.parent_id),
              site_type: asString(s.type) || asString(s.site_type),
              region: asString(s.region_name) || asString(s.region),
              area: asString(s.area_name) || asString(s.area),
              raw_json: s,
              synced_at: new Date().toISOString(),
            };
          })
          .filter((row): row is NonNullable<typeof row> => row !== null);

        if (siteRows.length > 0) {
          const { error } = await supabase
            .from("mitti_sites")
            .upsert(siteRows, { onConflict: "id" });
          if (error) {
            warnings.push(`Sites upsert warning: ${error.message}`);
          } else {
            sitesSynced = siteRows.length;
          }
        }
      }
    }

    // 2. Fetch Inspections (either single ID or latest N from feed)
    const feedItems = options.inspectionId
      ? [{ id: options.inspectionId }]
      : await fetchMittiInspectionsFeed({
          limit: options.limit ?? 10,
          completedOnly: options.completedOnly ?? false,
        });

    for (const feedRow of feedItems) {
      const inspectionId = asString(feedRow.id) || asString(feedRow.audit_id);
      if (!inspectionId) continue;

      try {
        const detailRaw = await fetchMittiInspectionDetails(inspectionId);
        const parsed = parseMittiInspection(feedRow, detailRaw);

        // Ensure referenced site exists so FK doesn't fail if /feed/sites omitted it
        if (parsed.siteId) {
          await supabase.from("mitti_sites").upsert(
            {
              id: parsed.siteId,
              name: parsed.siteName || `Site ${parsed.siteId.slice(0, 8)}`,
              raw_json: { id: parsed.siteId, name: parsed.siteName },
              synced_at: new Date().toISOString(),
            },
            { onConflict: "id" }
          );
        }

        const { error: inspErr } = await supabase.from("mitti_inspections").upsert(
          {
            id: parsed.id,
            site_id: parsed.siteId,
            site_name: parsed.siteName,
            template_id: parsed.templateId,
            template_name: parsed.templateName,
            title: parsed.title,
            completed: parsed.completed,
            archived: parsed.archived,
            score: parsed.score,
            total_score: parsed.totalScore,
            score_percentage: parsed.scorePercentage,
            conducted_at: parsed.conductedAt,
            modified_at: parsed.modifiedAt,
            prepared_by: parsed.preparedBy,
            client_signoff: parsed.clientSignoff,
            areas_json: parsed.areas,
            items_json: parsed.items,
            observations_json: parsed.observations,
            raw_json: {
              ...detailRaw,
              _feed: feedRow,
            },
            synced_at: new Date().toISOString(),
          },
          { onConflict: "id" }
        );

        if (inspErr) {
          warnings.push(`Inspection ${inspectionId} upsert failed: ${inspErr.message}`);
          continue;
        }
        inspectionsSynced += 1;

        // 3. Download media once & cache in Supabase Storage
        for (const mediaRef of parsed.mediaRefs) {
          try {
            const { data: existing } = await supabase
              .from("mitti_media")
              .select("id")
              .eq("id", mediaRef.id)
              .maybeSingle();

            if (existing) continue;

            const { buffer, mimeType } = await downloadMittiMedia(
              mediaRef.id,
              mediaRef.directUrl
            );
            const ext = getFileExtension(mimeType);
            const storagePath = `${parsed.id}/${mediaRef.id}.${ext}`;

            const { error: uploadErr } = await supabase.storage
              .from(mediaBucket)
              .upload(storagePath, buffer, {
                contentType: mimeType,
                upsert: true,
              });

            if (uploadErr) {
              warnings.push(`Media ${mediaRef.id} upload error: ${uploadErr.message}`);
              continue;
            }

            const { data: pub } = supabase.storage
              .from(mediaBucket)
              .getPublicUrl(storagePath);

            const { error: mediaErr } = await supabase.from("mitti_media").upsert(
              {
                id: mediaRef.id,
                inspection_id: parsed.id,
                item_id: mediaRef.itemId,
                item_label: mediaRef.itemLabel,
                media_type: mediaRef.mediaType,
                mime_type: mimeType,
                storage_path: storagePath,
                public_url: pub.publicUrl,
              },
              { onConflict: "id" }
            );

            if (mediaErr) {
              warnings.push(`Media ${mediaRef.id} DB error: ${mediaErr.message}`);
            } else {
              mediaSynced += 1;
            }
          } catch (mediaEx) {
            warnings.push(
              `Media ${mediaRef.id} fetch failed: ${
                mediaEx instanceof Error ? mediaEx.message : String(mediaEx)
              }`
            );
          }
        }
      } catch (inspEx) {
        warnings.push(
          `Inspection ${inspectionId} failed: ${
            inspEx instanceof Error ? inspEx.message : String(inspEx)
          }`
        );
      }
    }

    // 4. Sync Actions & Issues (Incidents)
    if (!options.inspectionId) {
      const [actions, incidents] = await Promise.all([
        fetchMittiActions(25),
        fetchMittiIssues(25),
      ]);

      const issueRows = [
        ...actions.map((a) => {
          const task = (a.task as Record<string, unknown> | undefined) || a;
          const statusObj = task.status as Record<string, unknown> | undefined;
          const siteObj = task.site as Record<string, unknown> | undefined;
          const inspObj = task.inspection as Record<string, unknown> | undefined;
          const collabs = Array.isArray(task.collaborators)
            ? (task.collaborators as Record<string, unknown>[])
            : [];
          const firstUser = collabs[0]?.user as
            | Record<string, unknown>
            | undefined;
          const assigneeName = firstUser
            ? [asString(firstUser.firstname), asString(firstUser.lastname)]
                .filter(Boolean)
                .join(" ") || null
            : asString(task.assignee_name);

          return {
            id:
              asString(task.task_id) ||
              asString(task.action_id) ||
              asString(task.id) ||
              crypto.randomUUID(),
            kind: "action" as const,
            unique_code: asString(task.unique_id) || asString(task.code),
            site_id: asString(siteObj?.id) || asString(task.site_id),
            inspection_id:
              asString(inspObj?.inspection_id) ||
              asString(inspObj?.id) ||
              asString(task.audit_id),
            title:
              asString(task.title) ||
              asString(task.description) ||
              "Mitti Action",
            description: asString(task.description),
            status:
              asString(statusObj?.label) ||
              asString(task.status) ||
              "To Do",
            priority: asString(task.priority) || asString(task.priority_id),
            category: "Action",
            assignee: assigneeName,
            due_at: asString(task.due_at),
            raw_json: a,
            synced_at: new Date().toISOString(),
          };
        }),
        ...incidents.map((inc) => ({
          id: asString(inc.id) || asString(inc.incident_id) || crypto.randomUUID(),
          kind: "incident" as const,
          unique_code: asString(inc.unique_id) || asString(inc.reference_id),
          site_id:
            asString((inc.site as Record<string, unknown> | undefined)?.id) ||
            asString(inc.site_id),
          inspection_id: asString(inc.inspection_id) || asString(inc.audit_id),
          title: asString(inc.title) || asString(inc.category_label) || "Mitti Issue",
          description: asString(inc.description),
          status: asString(inc.status) || "open",
          priority: asString(inc.priority),
          category: asString(inc.category_label) || asString(inc.category) || "Issue",
          assignee: asString(inc.assignee_name),
          due_at: asString(inc.due_at),
          raw_json: inc,
          synced_at: new Date().toISOString(),
        })),
      ];

      if (issueRows.length > 0) {
        const { error: issueErr } = await supabase
          .from("mitti_issues")
          .upsert(issueRows, { onConflict: "id" });
        if (issueErr) {
          warnings.push(`Issues upsert warning: ${issueErr.message}`);
        } else {
          issuesSynced = issueRows.length;
        }
      }
    }

    const status = warnings.length > 0 && inspectionsSynced === 0 ? "partial" : "success";

    await supabase.from("mitti_sync_logs").insert({
      trigger_type: options.triggerType,
      status,
      sites_synced: sitesSynced,
      inspections_synced: inspectionsSynced,
      media_synced: mediaSynced,
      issues_synced: issuesSynced,
      error_message: warnings.length > 0 ? warnings.join(" | ").slice(0, 1000) : null,
    });

    return {
      status,
      sitesSynced,
      inspectionsSynced,
      mediaSynced,
      issuesSynced,
      warnings,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabase
      .from("mitti_sync_logs")
      .insert({
        trigger_type: options.triggerType,
        status: "failed",
        sites_synced: sitesSynced,
        inspections_synced: inspectionsSynced,
        media_synced: mediaSynced,
        issues_synced: issuesSynced,
        error_message: message.slice(0, 1000),
      })
      .then(() => undefined, () => undefined);

    return {
      status: "failed",
      sitesSynced,
      inspectionsSynced,
      mediaSynced,
      issuesSynced,
      warnings,
      error: message,
    };
  }
}
