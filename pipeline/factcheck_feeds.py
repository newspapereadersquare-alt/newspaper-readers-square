"""Collect fact-checks published by independent fact-checkers and link each to a story it may relate to.

Linking is by meaning (embedding similarity) and is shown on the site as "related", never as a verdict on a story.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

from fetch import fetch_rss

log = logging.getLogger("pipeline")
LINK_MIN_SIMILARITY = 0.68  # stricter than story clustering: a wrong link is worse than a missing one
LINK_WINDOW = timedelta(days=7)


def load_factcheckers() -> list[dict]:
    return yaml.safe_load((Path(__file__).parent / "factcheckers.yaml").read_text())["factcheckers"]


def collect_fact_checks(factcheckers: list[dict]) -> list[tuple[dict, object]]:
    out = []
    for fc in factcheckers:
        try:
            for a in fetch_rss(fc, max_age_hours=24 * 14):
                out.append((fc, a))
        except Exception as e:
            log.warning("fact-check feed failed %s: %s", fc["id"], e)
    return out


def save_and_link(conn, model) -> int:
    """Fetch new fact-checks, store them, and (re)link recent unlinked ones to stories. Returns new count."""
    items = collect_fact_checks(load_factcheckers())
    with conn.cursor() as cur:
        urls = list({a.url for _, a in items})
        cur.execute("select url from fact_check_articles where url = any(%s)", (urls,))
        seen = {r[0] for r in cur.fetchall()}
        fresh, batch = [], set()
        for fc, a in items:
            if a.url in seen or a.url in batch:
                continue
            batch.add(a.url)
            fresh.append((fc, a))
        if fresh:
            vecs = model.encode([f"{a.title}. {a.snippet}".strip() for _, a in fresh],
                                normalize_embeddings=True, batch_size=64, show_progress_bar=False)
            for (fc, a), v in zip(fresh, vecs):
                cur.execute(
                    """insert into fact_check_articles (url, publisher_id, publisher, title, snippet, published_at, embedding)
                       values (%s, %s, %s, %s, %s, %s, %s) on conflict (url) do nothing""",
                    (a.url, fc["id"], fc["name"], a.title, a.snippet, a.published_at, v),
                )
        # Link recent unlinked fact-checks to the closest recent story, if close enough.
        since = datetime.now(timezone.utc) - LINK_WINDOW
        cur.execute("select id, embedding from fact_check_articles where story_id is null and published_at >= %s", (since,))
        for fid, emb in cur.fetchall():
            cur.execute("select id, similarity from match_story(%s, %s, %s)", (emb, since, LINK_MIN_SIMILARITY))
            row = cur.fetchone()
            if row:
                cur.execute("update fact_check_articles set story_id = %s, similarity = %s where id = %s", (row[0], row[1], fid))
    return len(fresh)
