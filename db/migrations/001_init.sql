-- Pip Ladder schema. Lives in its own "pip" schema, which Supabase does not expose through
-- its Data API, and every table has row level security enabled with no policies, so the
-- publishable key cannot read or write any of it. Only the server (DATABASE_URL) can.
create schema if not exists pip;

create table if not exists pip.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists pip.signals (
  id text primary key,
  pair text not null,
  strategy text not null,
  status text not null,
  active boolean not null,
  feed text not null default 'twelvedata',
  created_at timestamptz not null,
  data jsonb not null
);
create index if not exists signals_created_idx on pip.signals (created_at desc);
create index if not exists signals_active_idx on pip.signals (active) where active;

create table if not exists pip.candles (
  pair text not null,
  timeframe text not null,
  time bigint not null,
  open double precision not null,
  high double precision not null,
  low double precision not null,
  close double precision not null,
  primary key (pair, timeframe, time)
);

create table if not exists pip.state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table pip.settings enable row level security;
alter table pip.signals enable row level security;
alter table pip.candles enable row level security;
alter table pip.state enable row level security;
revoke all on schema pip from anon, authenticated;
