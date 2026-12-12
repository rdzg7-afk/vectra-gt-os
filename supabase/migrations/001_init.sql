-- Vectra GT OS · esquema Supabase. Só sessões finalizadas e configuração (nunca telemetria em alta frequência).
create table if not exists public.sessions (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  started_at  timestamptz not null,
  ended_at    timestamptz not null,
  data        jsonb not null,
  created_at  timestamptz not null default now()
);
create index if not exists sessions_user_started on public.sessions (user_id, started_at desc);

create table if not exists public.vehicle_config (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data        jsonb not null,
  updated_at  timestamptz not null default now()
);

alter table public.sessions       enable row level security;
alter table public.vehicle_config enable row level security;

create policy "sessions: dono lê e escreve" on public.sessions
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "config: dono lê e escreve" on public.vehicle_config
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
