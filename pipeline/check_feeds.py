"""Print the health of every feed in sources.yaml (used by the weekly 'Check feeds' workflow)."""
import yaml

from fetch import fetch_rss

sources = yaml.safe_load(open("sources.yaml"))["sources"]
sources += [dict(f, id="fc:" + f["id"]) for f in yaml.safe_load(open("factcheckers.yaml"))["factcheckers"]]
bad = 0
for s in sources:
    for url, section in ((s.get("feed_url"), "general"), (s.get("business_feed"), "business")):
        if not url:
            continue
        try:
            n = len(fetch_rss(s, max_age_hours=24 * 14 if s["id"].startswith("fc:") else 72, url=url, section=section))
            status = "OK  " if n else "EMPTY"
        except Exception as e:
            n, status = 0, f"FAIL {type(e).__name__}: {str(e)[:80]}"
        if not status.startswith("OK"):
            bad += 1
        print(f"{status:5} {s['id']:15} {section:8} recent={n:3} {url}")
print(f"\n{bad} feed(s) need attention")
