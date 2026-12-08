"""Pipeline entry point: fetch -> embed -> cluster -> fact-check -> save.

Runs every 30 minutes on GitHub Actions. Needs DATABASE_URL (Supabase Postgres connection string)
and optionally GOOGLE_FACTCHECK_API_KEY.
"""
from __future__ import annotations

import logging
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import psycopg
import yaml
from pgvector.psycopg import register_vector
from sentence_transformers import SentenceTransformer

from factcheck import search_fact_checks
from factcheck_feeds import save_and_link
from fetch import RawArticle, _domain, fetch_gdelt, fetch_rss

MODEL_NAME = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"  # 384-dim, multilingual
MATCH_WINDOW = timedelta(hours=48)
MIN_SIMILARITY = 0.62  # tune on real data
FACTCHECK_MIN_ARTICLES = 3  # only look up fact-checks for stories with real coverage

log = logging.getLogger("pipeline")


def load_sources() -> list[dict]:
    path = Path(__file__).parent / "sources.yaml"
    return yaml.safe_load(path.read_text())["sources"]


def ensure_schema(conn) -> None:
    """Apply db/migrations.sql (idempotent) so schema updates need no manual steps in Supabase."""
    path = Path(__file__).resolve().parent.parent / "db" / "migrations.sql"
    if path.exists():
        conn.execute(path.read_text())
        conn.commit()


def upsert_sources(conn, sources: list[dict]) -> None:
    with conn.cursor() as cur:
        for s in sources:
            cur.execute(
                """insert into sources (id, name, homepage, feed_url, country, region, ownership, leaning, leaning_reason)
                   values (%(id)s, %(name)s, %(homepage)s, %(feed_url)s, %(country)s, %(region)s, %(ownership)s,
                           %(leaning)s, %(leaning_reason)s)
                   on conflict (id) do update set name = excluded.name, homepage = excluded.homepage,
                     feed_url = excluded.feed_url, country = excluded.country, region = excluded.region,
                     ownership = excluded.ownership, leaning = excluded.leaning, leaning_reason = excluded.leaning_reason""",
                {"leaning": None, "leaning_reason": None, **s},
            )


def collect(sources: list[dict]) -> list[RawArticle]:
    articles: list[RawArticle] = []
    for s in sources:
        # A source may have a general feed, a business feed, or both. Wires without a public feed
        # are matched via GDELT instead.
        for url, section in ((s.get("feed_url"), "general"), (s.get("business_feed"), "business")):
            if not url:
                continue
            try:
                articles.extend(fetch_rss(s, url=url, section=section))
            except Exception as e:  # one broken feed must not stop the run
                log.warning("feed failed %s (%s): %s", s["id"], section, e)
    try:
        articles.extend(fetch_gdelt())
    except Exception as e:
        log.warning("gdelt failed: %s", e)
    # Map GDELT domains onto known sources where we can.
    by_domain = {_domain(s["homepage"]): s["id"] for s in sources}
    for a in articles:
        if a.source_id is None:
            a.source_id = by_domain.get(a.source_domain)
    return articles


def new_only(conn, articles: list[RawArticle]) -> list[RawArticle]:
    if not articles:
        return []
    urls = list({a.url for a in articles})
    with conn.cursor() as cur:
        cur.execute("select url from articles where url = any(%s)", (urls,))
        seen = {r[0] for r in cur.fetchall()}
    out: dict[str, RawArticle] = {}
    for a in articles:
        if a.url in seen:
            continue
        if a.url in out:
            if a.section == "business":  # same article in a general and a business feed
                out[a.url].section = "business"
            continue
        out[a.url] = a
    return list(out.values())


def assign_to_stories(conn, articles: list[RawArticle], vectors: np.ndarray) -> set[int]:
    """Attach each article to the closest recent story, or start a new one. Returns touched story ids."""
    touched: set[int] = set()
    since = datetime.now(timezone.utc) - MATCH_WINDOW
    with conn.cursor() as cur:
        for a, v in zip(articles, vectors):
            cur.execute("select id, similarity from match_story(%s, %s, %s)", (v, since, MIN_SIMILARITY))
            row = cur.fetchone()
            if row:
                story_id = row[0]
                # Running mean of the centroid, then re-normalise.
                cur.execute("select centroid, article_count from stories where id = %s", (story_id,))
                centroid, count = cur.fetchone()
                centroid = centroid.to_numpy() if hasattr(centroid, "to_numpy") else np.asarray(centroid)
                new_c = (centroid * count + v) / (count + 1)
                new_c = new_c / (np.linalg.norm(new_c) or 1.0)
                cur.execute(
                    """update stories set centroid = %s, article_count = article_count + 1,
                       last_seen = greatest(last_seen, %s) where id = %s""",
                    (new_c, a.published_at, story_id),
                )
            else:
                cur.execute(
                    """insert into stories (title, centroid, article_count, first_seen, last_seen)
                       values (%s, %s, 1, %s, %s) returning id""",
                    (a.title, v, a.published_at, a.published_at),
                )
                story_id = cur.fetchone()[0]
            cur.execute(
                """insert into articles (url, source_id, source_domain, title, snippet, language, published_at, embedding, story_id, section)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) on conflict (url) do nothing""",
                (a.url, a.source_id, a.source_domain, a.title, a.snippet, a.language, a.published_at, v, story_id, a.section),
            )
            touched.add(story_id)
    return touched


def refresh_titles(conn, story_ids: set[int]) -> None:
    """Use the article closest to the centroid as the story headline."""
    with conn.cursor() as cur:
        for sid in story_ids:
            cur.execute(
                """update stories s set title = a.title from (
                     select title from articles where story_id = %s
                     order by embedding <=> (select centroid from stories where id = %s) limit 1) a
                   where s.id = %s""",
                (sid, sid, sid),
            )


def attach_fact_checks(conn, story_ids: set[int]) -> None:
    """Look up published fact-check ratings for well-covered stories.

    Checks stories touched this run plus the biggest recent stories not checked in the last 6 hours,
    at most 40 per run to stay well inside the free API quota.
    """
    if not os.environ.get("GOOGLE_FACTCHECK_API_KEY"):
        log.info("Google fact-check key not set; skipping claim ratings")
        return
    with conn.cursor() as cur:
        cur.execute(
            """select id, title from stories
               where article_count >= %s and last_seen > now() - interval '2 days'
                 and (id = any(%s) or factchecked_at is null or factchecked_at < now() - interval '6 hours')
               order by article_count desc limit 40""",
            (FACTCHECK_MIN_ARTICLES, list(story_ids)),
        )
        rows = cur.fetchall()
        found = 0
        for sid, title in rows:
            matches = search_fact_checks(title)
            found += len(matches)
            for fc in matches:
                cur.execute(
                    """insert into fact_checks (story_id, claim_text, claimant, publisher, rating, review_url, review_date)
                       values (%s, %s, %s, %s, %s, %s, %s) on conflict (story_id, review_url) do nothing""",
                    (sid, fc["claim_text"], fc["claimant"], fc["publisher"], fc["rating"], fc["review_url"], fc["review_date"]),
                )
            cur.execute("update stories set factchecked_at = now() where id = %s", (sid,))
    log.info("Google fact-check lookups: %d stories checked, %d ratings found", len(rows), found)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    sources = load_sources()
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        ensure_schema(conn)
        register_vector(conn)
        upsert_sources(conn, sources)
        articles = new_only(conn, collect(sources))
        log.info("new articles: %d", len(articles))
        model = SentenceTransformer(MODEL_NAME)
        if not articles:
            log.info("new fact-checks: %d", save_and_link(conn, model))
            conn.commit()
            return 0
        texts = [f"{a.title}. {a.snippet}".strip() for a in articles]
        vectors = model.encode(texts, normalize_embeddings=True, batch_size=64, show_progress_bar=False)
        touched = assign_to_stories(conn, articles, vectors)
        refresh_titles(conn, touched)
        conn.commit()
        attach_fact_checks(conn, touched)
        conn.commit()
        log.info("new fact-checks: %d", save_and_link(conn, model))
        conn.commit()
        log.info("stories touched: %d", len(touched))
    return 0


if __name__ == "__main__":
    sys.exit(main())
