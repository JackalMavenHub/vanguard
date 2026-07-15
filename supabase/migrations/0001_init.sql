-- ============================================================================
-- ExamPrepAI — initial schema
-- Run this in the Supabase SQL Editor (or via `supabase db push`).
-- Creates all tables, enables Row Level Security, and seeds one sample exam.
-- ============================================================================

-- Needed for gen_random_uuid()
create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- profiles
-- One row per auth user. `id` is a FK to auth.users so profiles are deleted
-- when the user is deleted.
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text,
  avatar_url text,
  subscription_status text not null default 'free'
    check (subscription_status in ('free', 'pro', 'lifetime')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- exams
-- A niche exam a user can practise, e.g. category = 'Drone Pilot'.
-- ----------------------------------------------------------------------------
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null,
  difficulty text not null default 'medium'
    check (difficulty in ('easy', 'medium', 'hard')),
  created_at timestamptz not null default now()
);

create index if not exists exams_category_idx on public.exams (category);

-- ----------------------------------------------------------------------------
-- questions
-- Multiple-choice questions. `options` is a jsonb array of strings.
-- `correct_answer_index` is the 0-based index into that array.
-- ----------------------------------------------------------------------------
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  question_text text not null,
  options jsonb not null,
  correct_answer_index int not null check (correct_answer_index >= 0),
  explanation text not null default '',
  created_at timestamptz not null default now(),
  -- Guard: options must be a JSON array with at least 2 entries, and the
  -- correct index must fall within it.
  constraint options_is_array check (jsonb_typeof(options) = 'array'),
  constraint options_min_length check (jsonb_array_length(options) >= 2),
  constraint correct_index_in_range
    check (correct_answer_index < jsonb_array_length(options))
);

create index if not exists questions_exam_id_idx on public.questions (exam_id);

-- ----------------------------------------------------------------------------
-- progress
-- One row per answered question per user.
-- ----------------------------------------------------------------------------
create table if not exists public.progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid not null references public.questions (id) on delete cascade,
  is_correct boolean not null,
  answered_at timestamptz not null default now()
);

create index if not exists progress_user_id_idx on public.progress (user_id);

-- ============================================================================
-- Row Level Security
-- ============================================================================
alter table public.profiles  enable row level security;
alter table public.exams     enable row level security;
alter table public.questions enable row level security;
alter table public.progress  enable row level security;

-- profiles: a user can read/insert/update ONLY their own row.
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- exams & questions: content is readable by any authenticated user.
-- Writes go through the service_role key (edge function) which bypasses RLS,
-- so no INSERT/UPDATE policies are defined for regular users.
drop policy if exists "exams_select_authenticated" on public.exams;
create policy "exams_select_authenticated" on public.exams
  for select to authenticated using (true);

drop policy if exists "questions_select_authenticated" on public.questions;
create policy "questions_select_authenticated" on public.questions
  for select to authenticated using (true);

-- progress: a user can read and insert ONLY their own answers.
drop policy if exists "progress_select_own" on public.progress;
create policy "progress_select_own" on public.progress
  for select using (auth.uid() = user_id);

drop policy if exists "progress_insert_own" on public.progress;
create policy "progress_insert_own" on public.progress
  for insert with check (auth.uid() = user_id);

-- ============================================================================
-- Trigger: auto-create a profile row when a new auth user signs up.
-- ============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- Seed data — one sample exam so the app works immediately after setup.
-- (Delete this block if you only want AI-generated questions.)
-- ============================================================================
do $$
declare
  drone_exam_id uuid;
begin
  insert into public.exams (title, category, difficulty)
  values ('FAA Part 107 Practice', 'Drone Pilot', 'medium')
  returning id into drone_exam_id;

  insert into public.questions (exam_id, question_text, options, correct_answer_index, explanation)
  values
    (
      drone_exam_id,
      'What is the maximum allowable altitude for a small unmanned aircraft under Part 107?',
      '["200 feet AGL", "400 feet AGL", "500 feet AGL", "1,000 feet AGL"]'::jsonb,
      1,
      'Under Part 107, sUAS may not fly higher than 400 feet above ground level, unless within a 400-foot radius of a structure and no higher than 400 feet above the structure''s immediate uppermost limit.'
    ),
    (
      drone_exam_id,
      'When are you required to have your remote pilot certificate available?',
      '["Only during checkrides", "During all flight operations", "Only when flying at night", "Only in controlled airspace"]'::jsonb,
      1,
      'A remote pilot must have their certificate readily accessible during all UAS flight operations for inspection by the FAA or law enforcement.'
    ),
    (
      drone_exam_id,
      'What does the acronym METAR stand for?',
      '["Meteorological Aerodrome Report", "Metropolitan Air Traffic Report", "Measured Terminal Altitude Range", "Meteorological Terminal Aviation Radar"]'::jsonb,
      0,
      'A METAR (Meteorological Aerodrome Report) is a routine, hourly report of observed weather conditions at an airport.'
    );
end $$;
