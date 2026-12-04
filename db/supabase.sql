-- Pass Hunt Supabase schema
-- Run this in the Supabase SQL Editor (Dashboard → SQL Editor → New query).
-- All access is server-side through the service-role key; RLS has no public policies.

create table if not exists public.app_state (
  id smallint primary key default 1 check (id = 1),
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  player_id text not null unique,
  name text not null,
  email text not null default '',
  provider text not null default 'manual' check (provider in ('manual', 'google')),
  picture text,
  pass_phrase jsonb,
  created_at timestamptz not null default now(),
  last_login timestamptz not null default now()
);

alter table public.profiles enable row level security;

create index if not exists profiles_player_id_idx on public.profiles (player_id);
