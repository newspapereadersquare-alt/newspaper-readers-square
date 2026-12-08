-- Newspaper Readers Square database schema (Supabase Postgres + pgvector)
-- Run once in the Supabase SQL editor.

create extension if not exists vector;

-- One row per outlet. Labels are ours, with a written reason, so every label is traceable.
create table if not exists sources (
  id            text primary key,            -- short slug, e.g. 'bbc'
  name          text not null,
  homepage      text not null,
  feed_url      text,
  country       text not null,               -- ISO 3166-1 alpha-2
  region        text not null,               -- africa | europe | north_america | latin_america | middle_east | asia | oceania | global
  ownership     text not null,               -- public | private | state | nonprofit
  leaning       text,                        -- free-text label, e.g. 'centre-left (UK)'; null = not yet rated
  leaning_reason text,                       -- why, with links
  created_at    timestamptz default now()
);

-- A story is a cluster of articles about the same event.
create table if not exists stories (
  id            bigserial primary key,
  title         text not null,               -- headline of the most representative article
  centroid      vector(384) not null,        -- mean embedding of member articles
  article_count int not null default 0,
  first_seen    timestamptz not null default now(),
  last_seen     timestamptz not null default now()
);
create index if not exists stories_last_seen_idx on stories (last_seen desc);

create table if not exists articles (
  id            bigserial primary key,
  url           text unique not null,
  source_id     text references sources(id),
  source_domain text not null,               -- for GDELT articles from outlets not in our table
  title         text not null,
  snippet       text,                        -- short description only, never full text
  language      text,
  published_at  timestamptz not null,
  embedding     vector(384) not null,
  story_id      bigint references stories(id) on delete set null,
  fetched_at    timestamptz default now()
);
create index if not exists articles_story_idx on articles (story_id);
create index if not exists articles_published_idx on articles (published_at desc);

-- Published fact-checks matched to a story. We never write our own verdicts.
create table if not exists fact_checks (
  id            bigserial primary key,
  story_id      bigint references stories(id) on delete cascade,
  claim_text    text not null,
  claimant      text,
  publisher     text not null,               -- e.g. 'Africa Check'
  rating        text not null,               -- the fact-checker's own wording
  review_url    text not null,
  review_date   timestamptz,
  unique (story_id, review_url)
);

-- Find the closest recent story for a new article embedding.
create or replace function match_story(query_embedding vector(384), since timestamptz, min_similarity float)
returns table (id bigint, similarity float)
language sql stable as $$
  select s.id, 1 - (s.centroid <=> query_embedding) as similarity
  from stories s
  where s.last_seen >= since
    and 1 - (s.centroid <=> query_embedding) >= min_similarity
  order by s.centroid <=> query_embedding
  limit 1
$$;

-- ---------- Public read access for the website ----------
-- The website uses Supabase's public "anon" key, which can only read, never write.
alter table sources enable row level security;
alter table stories enable row level security;
alter table articles enable row level security;
alter table fact_checks enable row level security;
drop policy if exists "public read" on sources;     create policy "public read" on sources     for select using (true);
drop policy if exists "public read" on stories;     create policy "public read" on stories     for select using (true);
drop policy if exists "public read" on articles;    create policy "public read" on articles    for select using (true);
drop policy if exists "public read" on fact_checks; create policy "public read" on fact_checks for select using (true);

-- One row per recent story with its coverage spread, for the home page.
-- Articles from outlets not in our source table count under region 'other'.
create or replace view story_summaries with (security_invoker = true) as
select s.id, s.title, s.article_count, s.first_seen, s.last_seen,
       coalesce(jsonb_object_agg(r.region, r.n) filter (where r.region is not null), '{}'::jsonb) as regions,
       (select count(*) from fact_checks f where f.story_id = s.id) as fact_check_count
from stories s
left join lateral (
  select coalesce(src.region, 'other') as region, count(*) as n
  from articles a left join sources src on src.id = a.source_id
  where a.story_id = s.id
  group by 1
) r on true
where s.last_seen > now() - interval '3 days'
group by s.id;

-- Later changes live in db/migrations.sql, which the pipeline applies automatically.
