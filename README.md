# Spec Services · Mitti → Supabase Sync POC

Minimal Next.js + Supabase Proof of Concept demonstrating live ingestion from **Mitti (formerly SafetyCulture)** into **Supabase Postgres** + **Supabase Storage**.

## 1. Supabase Setup (One-Time)
1. Open your Supabase project → **SQL Editor → New Query**.
2. Paste and run the contents of `supabase/schema.sql` (creates `mitti_sites`, `mitti_inspections`, `mitti_media`, `mitti_issues`, `mitti_sync_logs`, and the public `mitti-media` bucket).

## 2. Environment Variables
Copy `.env.example` to `.env.local` and fill in your keys:
- `MITTI_API_TOKEN` (Service User token starting with `scapi_...` from Mitti Premium/Enterprise)
- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

## 3. Run the Demo
```bash
npm run dev
```
Open `http://localhost:3000` and click **Sync from Mitti**.

## 4. Postman Collection
Import `postman/Mitti_API_POC.postman_collection.json` into Postman, paste your token into `MITTI_TOKEN`, and test all 10 Mitti endpoints directly.
