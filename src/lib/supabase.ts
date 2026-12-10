import { createClient, SupabaseClient } from "@supabase/supabase-js";

export function getEnvStatus() {
  const mittiToken = process.env.MITTI_API_TOKEN?.trim() || "";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";

  return {
    mittiConfigured: Boolean(mittiToken),
    supabaseConfigured: Boolean(supabaseUrl && supabaseServiceKey),
    mediaBucket: process.env.SUPABASE_MEDIA_BUCKET?.trim() || "mitti-media",
    mittiBaseUrl: process.env.MITTI_API_BASE_URL?.trim() || "https://api.mitti.com",
  };
}

/**
 * Creates a server-side Supabase client using the service role key so
 * API routes can upsert synced Mitti rows and upload images to Storage.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local"
    );
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
