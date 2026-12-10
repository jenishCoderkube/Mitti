import { getEnvStatus } from "./supabase";

export interface ParsedAreaScore {
  id: string;
  title: string;
  score: number | null;
  totalScore: number | null;
  percentage: number | null;
  itemCount: number;
}

export interface ParsedChecklistItem {
  id: string;
  sectionTitle: string;
  label: string;
  type: string;
  answer: string;
  score: number | null;
  maxScore: number | null;
  note: string | null;
  flagged: boolean;
  mediaIds: string[];
}

export interface ParsedMediaRef {
  id: string;
  itemId: string | null;
  itemLabel: string;
  mediaType: string;
  directUrl: string | null;
}

export interface ParsedInspection {
  id: string;
  siteId: string | null;
  siteName: string | null;
  templateId: string | null;
  templateName: string | null;
  title: string;
  completed: boolean;
  archived: boolean;
  score: number | null;
  totalScore: number | null;
  scorePercentage: number | null;
  conductedAt: string | null;
  modifiedAt: string | null;
  preparedBy: string | null;
  clientSignoff: string | null;
  areas: ParsedAreaScore[];
  items: ParsedChecklistItem[];
  observations: string[];
  mediaRefs: ParsedMediaRef[];
}

function getMittiAuthHeaders(): HeadersInit {
  const token = process.env.MITTI_API_TOKEN?.trim();
  if (!token) {
    throw new Error("Missing MITTI_API_TOKEN in .env.local");
  }
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

/**
 * Wrapper around fetch for Mitti API calls with automatic 429 rate-limit backoff.
 */
export async function mittiRequest<T = unknown>(
  path: string,
  init: RequestInit = {},
  attempt = 0
): Promise<T> {
  const { mittiBaseUrl } = getEnvStatus();
  const url = path.startsWith("http") ? path : `${mittiBaseUrl}${path}`;

  const res = await fetch(url, {
    ...init,
    headers: {
      ...getMittiAuthHeaders(),
      ...(init.headers || {}),
    },
    cache: "no-store",
  });

  if (res.status === 429 && attempt < 2) {
    const resetSec = Number(res.headers.get("x-ratelimit-reset") || "2");
    const waitMs = Math.min(Math.max(resetSec, 1), 10) * 1000;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    return mittiRequest<T>(path, init, attempt + 1);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Mitti API ${res.status} on ${path}: ${text.slice(0, 300)}`);
  }

  return (await res.json()) as T;
}

export interface MittiFeedResponse<T = Record<string, unknown>> {
  metadata?: {
    next_page?: string | null;
    remaining_records?: number;
  };
  data?: T[];
}

export async function fetchMittiSites() {
  const sites: Record<string, unknown>[] = [];
  let nextPath: string | null =
    "/feed/sites?show_only_leaf_nodes=false&include_deleted=false";

  while (nextPath && sites.length < 500) {
    const res: MittiFeedResponse = await mittiRequest(nextPath);
    if (Array.isArray(res.data)) {
      sites.push(...res.data);
    }
    nextPath = res.metadata?.next_page || null;
  }
  return sites;
}

export async function fetchMittiInspectionsFeed(options: {
  limit?: number;
  completedOnly?: boolean;
  modifiedAfter?: string;
}) {
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 50);
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  if (options.completedOnly) {
    params.set("completed", "true");
  }
  if (options.modifiedAfter) {
    params.set("modified_after", options.modifiedAfter);
  }

  const res = await mittiRequest<MittiFeedResponse>(
    `/feed/inspections?${params.toString()}`
  );
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * Fetches full inspection details. Uses /inspections/v1/inspections/{id}/details
 * with media URLs enabled, falling back to /inspections/v1/inspections/{id} or /audits/{id}.
 */
export async function fetchMittiInspectionDetails(inspectionId: string) {
  try {
    return await mittiRequest<Record<string, unknown>>(
      `/inspections/v1/inspections/${encodeURIComponent(
        inspectionId
      )}/details?include_media_url=true`
    );
  } catch {
    try {
      return await mittiRequest<Record<string, unknown>>(
        `/inspections/v1/inspections/${encodeURIComponent(inspectionId)}`
      );
    } catch {
      return await mittiRequest<Record<string, unknown>>(
        `/audits/${encodeURIComponent(inspectionId)}`
      );
    }
  }
}

export async function downloadMittiMedia(
  mediaId: string,
  directUrl?: string | null
): Promise<{ buffer: Buffer; mimeType: string }> {
  const token = process.env.MITTI_API_TOKEN?.trim();
  const { mittiBaseUrl } = getEnvStatus();

  let targetUrl = directUrl || "";

  if (!targetUrl) {
    const meta = await mittiRequest<{ url?: string; download_url?: string }>(
      `/media/v1/download/${encodeURIComponent(mediaId)}`
    );
    targetUrl = meta.url || meta.download_url || "";
  }

  if (!targetUrl) {
    targetUrl = `${mittiBaseUrl}/media/v1/download/${encodeURIComponent(mediaId)}`;
  }

  const res = await fetch(targetUrl, {
    headers: targetUrl.includes("api.mitti.com") && token
      ? { Authorization: `Bearer ${token}` }
      : undefined,
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Failed downloading media ${mediaId}: HTTP ${res.status}`);
  }

  const mimeType = res.headers.get("content-type") || "image/jpeg";
  const arrayBuffer = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType,
  };
}

export async function fetchMittiActions(limit = 25) {
  try {
    const res = await mittiRequest<{
      actions?: Record<string, unknown>[];
      data?: Record<string, unknown>[];
    }>("/tasks/v1/actions/list", {
      method: "POST",
      body: JSON.stringify({ page_size: limit }),
    });
    return res.actions || res.data || [];
  } catch {
    return [];
  }
}

export async function fetchMittiIssues(limit = 25) {
  try {
    const res = await mittiRequest<{
      incidents?: Record<string, unknown>[];
      issues?: Record<string, unknown>[];
      data?: Record<string, unknown>[];
    }>("/tasks/v1/incidents/list", {
      method: "POST",
      body: JSON.stringify({ page_size: limit }),
    });
    return res.incidents || res.issues || res.data || [];
  } catch {
    return [];
  }
}

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function asArray(val: unknown): Record<string, unknown>[] {
  return Array.isArray(val) ? val.map(asRecord) : [];
}

function pickString(...values: unknown[]): string | null {
  for (const v of values) {
    if (typeof v === "string" && v.trim().length > 0) {
      return v.trim();
    }
  }
  return null;
}

function pickNumber(...values: unknown[]): number | null {
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v)) {
      return v;
    }
    if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) {
      return Number(v);
    }
  }
  return null;
}

function extractAnswerText(item: Record<string, unknown>): string {
  // Mitti /inspections/v1/.../details response structure
  const questionItem = asRecord(item.question_item);
  const qResponses = asArray(questionItem.responses);
  if (qResponses.length > 0) {
    const joined = qResponses
      .map((r) => pickString(r.label, r.value, r.text))
      .filter(Boolean)
      .join(", ");
    if (joined) return joined;
  }

  const listItem = asRecord(item.list_item);
  const listSelected = asArray(listItem.responses);
  if (listSelected.length > 0) {
    const joined = listSelected
      .map((r) => pickString(r.label, r.value, r.text))
      .filter(Boolean)
      .join(", ");
    if (joined) return joined;
  }

  const textItem = asRecord(item.text_item);
  const datetimeItem = asRecord(item.datetime_item);
  const addressItem = asRecord(item.address_item);
  const siteItem = asRecord(item.site_item);
  const signatureItem = asRecord(item.signature_item);
  const checkboxItem = asRecord(item.checkbox_item);
  const sliderItem = asRecord(item.slider_item);

  const v1Value = pickString(
    textItem.text,
    datetimeItem.datetime,
    addressItem.location_text,
    siteItem.name,
    signatureItem.name,
    typeof checkboxItem.checked === "boolean"
      ? checkboxItem.checked
        ? "Checked"
        : "Unchecked"
      : null,
    sliderItem.value !== undefined ? String(sliderItem.value) : null
  );
  if (v1Value) return v1Value;

  // Legacy /audits/{id} structure fallback
  const responses = asRecord(item.responses);
  const selected = asArray(responses.selected);
  if (selected.length > 0) {
    return selected
      .map((s) => pickString(s.label, s.text, s.value))
      .filter(Boolean)
      .join(", ");
  }

  return (
    pickString(
      responses.text,
      responses.value,
      responses.name,
      responses.datetime,
      item.response_text,
      item.value
    ) || "—"
  );
}

function extractMediaFromItem(
  item: Record<string, unknown>,
  itemLabel: string,
  itemId: string | null
): ParsedMediaRef[] {
  const refs: ParsedMediaRef[] = [];
  const responses = asRecord(item.responses);
  const attachments = asRecord(item.attachments);
  const mediaItem = asRecord(item.media_item);
  const signatureItem = asRecord(item.signature_item);

  const candidates = [
    ...asArray(attachments.media),
    ...asArray(item.media),
    ...asArray(responses.media),
    ...(mediaItem.media ? asArray(mediaItem.media) : []),
    ...(signatureItem.media ? [asRecord(signatureItem.media)] : []),
    ...(responses.image ? [asRecord(responses.image)] : []),
  ];

  for (const m of candidates) {
    const id = pickString(m.media_id, m.id, m.token);
    if (!id) continue;
    refs.push({
      id,
      itemId,
      itemLabel,
      mediaType: pickString(m.media_type, m.type) || "MEDIA_TYPE_IMAGE",
      directUrl: pickString(m.url, m.download_url, m.href),
    });
  }
  return refs;
}

/**
 * Normalizes Mitti's dynamic inspection JSON (from /inspections/v1/.../details or /audits/{id})
 * into clean portal-ready structures regardless of property template shape.
 */
export function parseMittiInspection(
  feedRow: Record<string, unknown>,
  detailRaw: Record<string, unknown>
): ParsedInspection {
  const root = asRecord(detailRaw.inspection || detailRaw);
  const v1Meta = asRecord(root.metadata);
  const v1Template = asRecord(root.template);
  const v1Score = asRecord(v1Meta.score);
  const v1Site = asRecord(v1Meta.site);
  const v1Owner = asRecord(v1Meta.owner);

  const auditData = asRecord(root.audit_data || detailRaw.audit_data);
  const templateData = asRecord(root.template_data || detailRaw.template_data);
  const legacyTemplateMeta = asRecord(templateData.metadata);

  const id =
    pickString(
      feedRow.id,
      feedRow.audit_id,
      v1Meta.inspection_id,
      root.id,
      root.audit_id
    ) || crypto.randomUUID();

  const headerItems = asArray(root.header_items || detailRaw.header_items);
  const bodyItems = asArray(root.items || detailRaw.items);
  const allItems = [...headerItems, ...bodyItems];

  const sectionLookup = new Map<string, string>();
  const areaBuckets = new Map<string, ParsedAreaScore>();

  for (const item of allItems) {
    const type = (pickString(item.type) || "").toLowerCase();
    const itemId = pickString(item.item_id, item.id);
    if ((type === "section" || type === "page") && itemId) {
      const label = pickString(item.label, item.title) || "Section";
      sectionLookup.set(itemId, label);
      // Skip Title Page from scored area cards unless it actually carries a score
      const combinedScore = asRecord(item.combined_item_score);
      const scoring = asRecord(item.scoring);
      const areaScore = pickNumber(
        combinedScore.combined_score,
        scoring.score,
        item.score
      );
      const areaTotal = pickNumber(
        combinedScore.combined_max_score,
        scoring.total_score,
        scoring.max_score,
        item.max_score
      );
      const areaPct = pickNumber(
        combinedScore.combined_score_percentage,
        scoring.score_percentage,
        item.score_percentage
      );

      if (type === "section" || areaTotal !== null || areaPct !== null) {
        areaBuckets.set(itemId, {
          id: itemId,
          title: label,
          score: areaScore,
          totalScore: areaTotal,
          percentage: areaPct,
          itemCount: 0,
        });
      }
    }
  }

  const parsedItems: ParsedChecklistItem[] = [];
  const mediaRefs: ParsedMediaRef[] = [];
  const observations: string[] = [];

  let preparedBy: string | null = pickString(
    feedRow.prepared_by,
    feedRow.author_name,
    v1Owner.name,
    auditData.prepared_by,
    auditData.author
  );
  let clientSignoff: string | null = null;
  const siteId = pickString(
    v1Site.site_id,
    auditData.site_id,
    asRecord(auditData.site).id,
    feedRow.site_id
  );
  let siteName = pickString(
    v1Site.site_name,
    asRecord(auditData.site).name,
    feedRow.client_site,
    feedRow.location
  );

  for (const item of allItems) {
    const type = (pickString(item.type) || "question").toLowerCase();
    if (type === "section" || type === "page") continue;

    const itemId = pickString(item.item_id, item.id) || crypto.randomUUID();
    const label =
      pickString(item.label, item.title, item.question) ||
      (type === "question" ? "Checklist Question" : "Checklist Item");
    const parentId = pickString(item.parent_id);
    const sectionTitle =
      (parentId && sectionLookup.get(parentId)) || "General & Header";

    const attachments = asRecord(item.attachments);
    const responses = asRecord(item.responses);
    const itemScoreObj = asRecord(item.item_score);
    const scoring = asRecord(item.scoring);

    const answer = extractAnswerText(item);
    const note = pickString(
      attachments.note,
      item.notes,
      responses.notes,
      item.comment
    );
    const score = pickNumber(
      itemScoreObj.score,
      scoring.score,
      item.score
    );
    const maxScore = pickNumber(
      itemScoreObj.max_score,
      scoring.max_score,
      scoring.total_score,
      item.max_score
    );
    const flagged = Boolean(
      item.flagged ||
        responses.failed ||
        (score !== null && maxScore !== null && maxScore > 0 && score / maxScore <= 0.4)
    );

    const itemMedia = extractMediaFromItem(item, label, itemId);
    mediaRefs.push(...itemMedia);

    if (note) {
      for (const line of note.split(/\r?\n/)) {
        if (line.trim()) observations.push(`${label}: ${line.trim()}`);
      }
    }

    const lowerLabel = label.toLowerCase();
    if (!siteName && (lowerLabel.includes("site") || lowerLabel.includes("location"))) {
      if (answer !== "—") siteName = answer;
    }
    if (!preparedBy && lowerLabel.includes("prepared")) {
      if (answer !== "—") preparedBy = answer;
    }
    if (
      type === "signature" ||
      lowerLabel.includes("client sign") ||
      lowerLabel.includes("client name")
    ) {
      const sigName = pickString(
        asRecord(item.signature_item).name,
        responses.name,
        answer !== "—" ? answer : null
      );
      if (sigName) clientSignoff = sigName;
    }

    if (parentId && areaBuckets.has(parentId)) {
      const bucket = areaBuckets.get(parentId)!;
      bucket.itemCount += 1;
      if (score !== null && maxScore !== null && bucket.percentage === null) {
        bucket.score = (bucket.score ?? 0) + score;
        bucket.totalScore = (bucket.totalScore ?? 0) + maxScore;
      }
    }

    parsedItems.push({
      id: itemId,
      sectionTitle,
      label,
      type,
      answer,
      score,
      maxScore,
      note,
      flagged,
      mediaIds: itemMedia.map((m) => m.id),
    });
  }

  const areas = Array.from(areaBuckets.values()).map((area) => {
    if (area.percentage === null && area.score !== null && area.totalScore) {
      return {
        ...area,
        percentage: Math.round((area.score / area.totalScore) * 10000) / 100,
      };
    }
    return area;
  });

  const score = pickNumber(
    v1Score.combined_score,
    auditData.score,
    root.score,
    feedRow.score
  );
  const totalScore = pickNumber(
    v1Score.combined_total_score,
    auditData.total_score,
    root.total_score,
    feedRow.max_score,
    feedRow.total_score
  );
  let scorePercentage = pickNumber(
    v1Score.combined_score_percentage,
    auditData.score_percentage,
    root.score_percentage,
    feedRow.score_percentage
  );
  if (scorePercentage === null && score !== null && totalScore && totalScore > 0) {
    scorePercentage = Math.round((score / totalScore) * 10000) / 100;
  }

  return {
    id,
    siteId,
    siteName,
    templateId: pickString(v1Template.template_id, root.template_id, feedRow.template_id),
    templateName: pickString(
      v1Template.template_name,
      legacyTemplateMeta.name,
      auditData.template_name,
      feedRow.template_name
    ),
    title:
      pickString(
        v1Meta.inspection_name,
        auditData.name,
        root.title,
        feedRow.name,
        siteName,
        v1Template.template_name
      ) || `Inspection ${id.slice(0, 8)}`,
    completed: Boolean(
      v1Meta.is_marked_as_complete ??
        auditData.date_completed ??
        root.completed ??
        feedRow.completed ??
        true
    ),
    archived: Boolean(v1Meta.is_archived ?? root.archived ?? feedRow.archived ?? false),
    score,
    totalScore,
    scorePercentage,
    conductedAt: pickString(
      v1Meta.completed_time,
      feedRow.date_completed,
      feedRow.conducted_on,
      auditData.date_completed,
      auditData.date_started,
      feedRow.date_started
    ),
    modifiedAt: pickString(
      v1Meta.last_modified_time,
      root.modified_at,
      auditData.date_modified,
      feedRow.modified_at
    ),
    preparedBy,
    clientSignoff,
    areas,
    items: parsedItems,
    observations,
    mediaRefs,
  };
}
