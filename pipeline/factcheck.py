"""Look up published fact-checks with the Google Fact Check Tools Claim Search API.

We only ever show a fact-checker's own rating, with their name and a link. We never make our own verdicts.
"""
from __future__ import annotations

import os
import re

import logging

import requests

log = logging.getLogger("pipeline")

CLAIM_SEARCH_URL = "https://factchecktools.googleapis.com/v1alpha1/claims:search"

_STOP = set("""a an the of to in on for and or but with at by from as is are was were be been has have had
it its this that these those after before over under into about says said say new will would could""".split())


def _keywords(title: str, limit: int = 6) -> list[str]:
    words = re.findall(r"[A-Za-z][A-Za-z'-]+", title)
    keep = [w for w in words if w.lower() not in _STOP and len(w) > 2]
    # Prefer capitalised words (names, places), then the rest.
    keep.sort(key=lambda w: (not w[0].isupper(),))
    return keep[:limit]


def _overlap(a: str, b: str) -> float:
    ta = {w.lower() for w in _keywords(a, 20)}
    tb = {w.lower() for w in _keywords(b, 20)}
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / min(len(ta), len(tb))


def search_fact_checks(story_title: str, max_age_days: int = 60, min_overlap: float = 0.5) -> list[dict]:
    """Return fact-checks whose claim text shares enough key terms with the story headline."""
    api_key = os.environ.get("GOOGLE_FACTCHECK_API_KEY")
    if not api_key:
        return []
    query = " ".join(_keywords(story_title))
    if not query:
        return []
    try:
        resp = requests.get(CLAIM_SEARCH_URL, params={
            "query": query,
            "maxAgeDays": max_age_days,
            "pageSize": 10,
            "key": api_key,
        }, timeout=20)
    except requests.RequestException as e:
        log.warning("Google Fact Check API request failed: %s", type(e).__name__)
        return []
    if resp.status_code != 200:
        log.warning("Google Fact Check API returned %s: %s", resp.status_code, resp.text[:200])
        return []
    results = []
    for claim in resp.json().get("claims", []):
        text = claim.get("text", "")
        if _overlap(story_title, text) < min_overlap:
            continue
        for review in claim.get("claimReview", []):
            if not review.get("url") or not review.get("textualRating"):
                continue
            results.append({
                "claim_text": text,
                "claimant": claim.get("claimant"),
                "publisher": (review.get("publisher") or {}).get("name") or (review.get("publisher") or {}).get("site") or "Unknown",
                "rating": review["textualRating"],
                "review_url": review["url"],
                "review_date": review.get("reviewDate"),
            })
    return results
