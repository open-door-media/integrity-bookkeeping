-- ═════════════════════════════════════════════════════════════════════════════
-- Multiple lot locations per client — 2026-12-18
-- ADDITIVE ONLY: creates one new table and copies existing lot locations into it.
-- No existing table, column or row is changed or removed. Safe to re-run.
--
-- Run in: Supabase Dashboard → SQL Editor → paste → Run.
-- Rollback: see the bottom of this file.
-- ═════════════════════════════════════════════════════════════════════════════

-- ─── 1. Table: one row per lot ───────────────────────────────────────────────
create table if not exists client_lots (
  id          bigint      primary key,
  client_id   bigint      not null references clients(id) on delete cascade,
  location    text        not null default '',   -- Where is it?
  contents    text        not null default '',   -- What's there? (items, box count, notes)
  stored_date date,                              -- Stored since
  in_sale     boolean     not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists client_lots_client_idx on client_lots (client_id);

-- ─── 2. Copy the locations already entered on the desktop ────────────────────
-- The old clients.lot_* columns are only read here, and are left as they are.
-- The client id is reused as the lot id so a re-run cannot create duplicates.
insert into client_lots (id, client_id, location, stored_date, in_sale)
select id, id, coalesce(lot_location, ''), nullif(lot_stored_date::text, '')::date, coalesce(lot_in_sale, false)
from clients
where coalesce(lot_location, '') <> '' or coalesce(lot_in_sale, false)
on conflict (id) do nothing;

-- ─── 3. Realtime ─────────────────────────────────────────────────────────────
alter table client_lots replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'client_lots'
  ) then
    alter publication supabase_realtime add table client_lots;
  end if;
end $$;

-- ─── 4. Access (same pattern as leads) ───────────────────────────────────────
alter table client_lots enable row level security;

drop policy if exists "client_lots_app_access" on client_lots;

create policy "client_lots_app_access"
  on client_lots
  for all
  to anon, authenticated
  using (true)
  with check (true);

-- ─── Verify (read-only, run separately) ──────────────────────────────────────
-- select c.name, l.location, l.stored_date, l.in_sale
--   from client_lots l join clients c on c.id = l.client_id;

-- ─── ROLLBACK (removes only what this file created) ──────────────────────────
-- drop table if exists client_lots;
