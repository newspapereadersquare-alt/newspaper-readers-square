-- Idempotent schema updates, applied automatically by the pipeline at the start of every run.
-- Safe to run many times. Add new changes at the end.

-- 2026-12-08: business news
alter table articles add column if not exists section text not null default 'general';  -- general | business
create index if not exists articles_section_idx on articles (section);


-- 2026-12-08: articles published by independent fact-checkers, linked to stories they may relate to
create table if not exists fact_check_articles (
  id            bigserial primary key,
  url           text unique not null,
  publisher_id  text not null,
  publisher     text not null,
  title         text not null,
  snippet       text,
  published_at  timestamptz not null,
  embedding     vector(384) not null,
  story_id      bigint references stories(id) on delete set null,
  similarity    float,
  fetched_at    timestamptz default now()
);
create index if not exists fca_published_idx on fact_check_articles (published_at desc);
create index if not exists fca_story_idx on fact_check_articles (story_id);
alter table fact_check_articles enable row level security;
drop policy if exists "public read" on fact_check_articles;
create policy "public read" on fact_check_articles for select using (true);

-- The view is rebuilt on every run so its columns can change freely. Keep only ONE definition here.
drop view if exists story_summaries;
create view story_summaries with (security_invoker = true) as
select s.id, s.title, s.article_count, s.first_seen, s.last_seen,
       coalesce(jsonb_object_agg(r.region, r.n) filter (where r.region is not null), '{}'::jsonb) as regions,
       (select count(*) from fact_checks f where f.story_id = s.id) as fact_check_count,
       (select count(*) from articles a where a.story_id = s.id and a.section = 'business') as business_count,
       (select count(*) from articles a join sources src on src.id = a.source_id
         where a.story_id = s.id and src.country = 'NG') as nigeria_count,
       (select count(*) from fact_check_articles fc where fc.story_id = s.id) as related_fact_check_count
from stories s
left join lateral (
  select coalesce(src.region, 'other') as region, count(*) as n
  from articles a left join sources src on src.id = a.source_id
  where a.story_id = s.id
  group by 1
) r on true
where s.last_seen > now() - interval '3 days'
group by s.id;

-- 2026-12-08: remember when each story was last checked against Google's fact-check index
alter table stories add column if not exists factchecked_at timestamptz;

-- Make sure the website's public role can read the rebuilt view and the fact-check table.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant select on story_summaries, fact_check_articles to anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select on story_summaries, fact_check_articles to authenticated;
  end if;
end $$;

-- 2026-12-08: Punch and Vanguard "business" feeds turned out to mirror their main feeds; untag those articles.
update articles set section = 'general' where source_id in ('punch', 'vanguard') and section = 'business';
