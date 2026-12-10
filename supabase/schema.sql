-- Run this once in your Supabase SQL Editor (Project -> SQL Editor -> New Query)

-- 1. Sites synced from Mitti (/feed/sites)
create table if not exists public.mitti_sites (
  id text primary key,
  name text not null,
  parent_id text,
  site_type text,
  region text,
  area text,
  raw_json jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now()
);

-- 2. Inspections synced from Mitti (/feed/inspections + /inspections/v1/inspections/{id}/details)
create table if not exists public.mitti_inspections (
  id text primary key,
  site_id text references public.mitti_sites(id) on delete set null,
  site_name text,
  template_id text,
  template_name text,
  title text not null,
  completed boolean not null default false,
  archived boolean not null default false,
  score numeric,
  total_score numeric,
  score_percentage numeric,
  conducted_at timestamptz,
  modified_at timestamptz,
  prepared_by text,
  client_signoff text,
  areas_json jsonb not null default '[]'::jsonb,
  items_json jsonb not null default '[]'::jsonb,
  observations_json jsonb not null default '[]'::jsonb,
  raw_json jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now()
);

-- 3. Media files downloaded from Mitti and stored permanently in Supabase Storage
create table if not exists public.mitti_media (
  id text primary key,
  inspection_id text not null references public.mitti_inspections(id) on delete cascade,
  item_id text,
  item_label text,
  media_type text,
  mime_type text,
  storage_path text not null,
  public_url text not null,
  created_at timestamptz not null default now()
);

-- 4. Actions & Issues (Incidents) synced from Mitti
create table if not exists public.mitti_issues (
  id text primary key,
  kind text not null check (kind in ('action', 'incident')),
  unique_code text,
  site_id text,
  inspection_id text,
  title text not null,
  description text,
  status text,
  priority text,
  category text,
  assignee text,
  due_at timestamptz,
  raw_json jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now()
);

-- 5. Sync history log for demo visibility
create table if not exists public.mitti_sync_logs (
  id bigserial primary key,
  trigger_type text not null default 'manual',
  status text not null,
  sites_synced integer not null default 0,
  inspections_synced integer not null default 0,
  media_synced integer not null default 0,
  issues_synced integer not null default 0,
  error_message text,
  created_at timestamptz not null default now()
);

-- 6. Storage bucket for Mitti inspection photos & signatures
insert into storage.buckets (id, name, public)
values ('mitti-media', 'mitti-media', true)
on conflict (id) do update set public = true;

-- Allow public read access to mitti-media bucket for the demo UI
drop policy if exists "Public read mitti-media" on storage.objects;
create policy "Public read mitti-media"
on storage.objects for select
to public
using (bucket_id = 'mitti-media');
