"""Fetch headlines from publisher RSS feeds and the GDELT DOC 2.0 API.

Only headline, link, short snippet, time and source are kept. Full article text is never stored.
"""
from __future__ import annotations

import html
import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import feedparser
import requests

USER_AGENT = "NewspaperReadersSquareBot/0.1 (+news aggregator; headlines and links only)"
SNIPPET_MAX = 280
GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc"


@dataclass
class RawArticle:
    url: str
    title: str
    snippet: str
    published_at: datetime
    source_domain: str
    source_id: str | None = None
    language: str | None = None
    section: str = "general"  # general | business


def _clean(text: str | None) -> str:
    if not text:
        return ""
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:SNIPPET_MAX]


def _domain(url: str) -> str:
    host = urlparse(url).netloc.lower()
    return host[4:] if host.startswith("www.") else host


def fetch_rss(source: dict, max_age_hours: int = 48, url: str | None = None, section: str = "general") -> list[RawArticle]:
    """Read one of a source's RSS feeds (general by default). Returns recent items only."""
    resp = requests.get(url or source["feed_url"], headers={"User-Agent": USER_AGENT}, timeout=20)
    resp.raise_for_status()
    feed = feedparser.parse(resp.content)
    cutoff = datetime.now(timezone.utc) - timedelta(hours=max_age_hours)
    out: list[RawArticle] = []
    for entry in feed.entries:
        link = entry.get("link")
        title = _clean(entry.get("title"))
        if not link or not title:
            continue
        parsed = entry.get("published_parsed") or entry.get("updated_parsed")
        published = datetime(*parsed[:6], tzinfo=timezone.utc) if parsed else datetime.now(timezone.utc)
        if published < cutoff:
            continue
        out.append(RawArticle(
            url=link,
            title=title,
            snippet=_clean(entry.get("summary")),
            published_at=published,
            source_domain=_domain(link),
            source_id=source["id"],
            language=source.get("language"),
            section=section,
        ))
    return out


def fetch_gdelt(query: str = "sourcelang:english", timespan: str = "2h", max_records: int = 250) -> list[RawArticle]:
    """Pull recent articles from GDELT for wider discovery (headline + link only)."""
    params = {
        "query": query,
        "mode": "artlist",
        "format": "json",
        "timespan": timespan,
        "maxrecords": max_records,
        "sort": "datedesc",
    }
    for attempt in range(3):  # GDELT allows about one request every 5 seconds per IP; shared CI IPs hit 429
        resp = requests.get(GDELT_URL, params=params, headers={"User-Agent": USER_AGENT}, timeout=30)
        if resp.status_code != 429:
            break
        time.sleep(10 * (attempt + 1))
    resp.raise_for_status()
    try:
        data = resp.json()
    except ValueError:  # GDELT returns plain text on bad queries
        return []
    out: list[RawArticle] = []
    for item in data.get("articles", []):
        url, title = item.get("url"), _clean(item.get("title"))
        if not url or not title:
            continue
        try:
            published = datetime.strptime(item["seendate"], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        except (KeyError, ValueError):
            published = datetime.now(timezone.utc)
        out.append(RawArticle(
            url=url,
            title=title,
            snippet="",
            published_at=published,
            source_domain=_domain(url),
            language=(item.get("language") or "").lower() or None,
        ))
    return out
