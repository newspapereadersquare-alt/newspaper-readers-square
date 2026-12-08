-- Idempotent schema updates, applied automatically by the pipeline at the start of every run.
-- Safe to run many times. Add new changes at the end.

-- 2026-12-08: business news
alter table articles add column if not exists section text not null default 'general';  -- general | business
create index if not exists articles_section_idx on articles (section);

create or replace view story_summaries with (security_invoker = true) as
select s.id, s.title, s.article_count, s.first_seen, s.last_seen,
       coalesce(jsonb_object_agg(r.region, r.n) filter (where r.region is not null), '{}'::jsonb) as regions,
       (select count(*) from fact_checks f where f.story_id = s.id) as fact_check_count,
       (select count(*) from articles a where a.story_id = s.id and a.section = 'business') as business_count,
       (select count(*) from articles a join sources src on src.id = a.source_id
         where a.story_id = s.id and src.country = 'NG') as nigeria_count
from stories s
left join lateral (
  select coalesce(src.region, 'other') as region, count(*) as n
  from articles a left join sources src on src.id = a.source_id
  where a.story_id = s.id
  group by 1
) r on true
where s.last_seen > now() - interval '3 days'
group by s.id;
