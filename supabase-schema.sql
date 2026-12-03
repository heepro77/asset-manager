-- 자산관리 앱 (heepro77/asset-manager) — Supabase 스키마
-- 프로젝트 jcwqckpeermclndcerqq 에 am_ 접두사로 만듭니다.

create table if not exists public.am_collections (
  id text primary key,
  code text not null default '',
  title text not null default '',
  kind text not null default 'loan_interest',
  principal numeric default 0,
  rate_label text default '',
  monthly_amount numeric default 0,
  next_date date,
  maturity_date date,
  interest_only boolean default false,
  active boolean default true,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists am_collections_next_idx on public.am_collections (next_date);

create table if not exists public.am_assets (
  id text primary key,
  name text not null default '',
  category text not null default 'realestate',
  amount numeric default 0,
  deleted boolean default false,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists am_assets_cat_idx on public.am_assets (category);

create table if not exists public.am_expenses (
  id text primary key,
  title text not null default '',
  category text not null default 'insurance',
  cycle text not null default 'monthly',
  amount numeric default 0,
  due_day int,
  due_date date,
  paid_month text default '',
  deleted boolean default false,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists am_expenses_cat_idx on public.am_expenses (category);

alter table public.am_collections enable row level security;
alter table public.am_assets      enable row level security;
alter table public.am_expenses    enable row level security;

drop policy if exists am_anon_all on public.am_collections;
create policy am_anon_all on public.am_collections for all to anon, authenticated using (true) with check (true);
drop policy if exists am_anon_all on public.am_assets;
create policy am_anon_all on public.am_assets      for all to anon, authenticated using (true) with check (true);
drop policy if exists am_anon_all on public.am_expenses;
create policy am_anon_all on public.am_expenses    for all to anon, authenticated using (true) with check (true);

grant select, insert, update, delete on public.am_collections to anon, authenticated;
grant select, insert, update, delete on public.am_assets      to anon, authenticated;
grant select, insert, update, delete on public.am_expenses    to anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['am_collections','am_assets','am_expenses'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
