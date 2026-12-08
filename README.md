# Newspaper Readers Square

Every side of the news, with independent fact-checks. Groups global coverage of each story, shows which regions and kinds of outlets are covering it, and links claims to fact-checks published by independent fact-checkers. We never issue our own true/false verdicts.

## What's here

| Folder | What it is |
| --- | --- |
| `pipeline/` | Python job: fetches RSS + GDELT headlines, groups them into stories, looks up fact-checks, saves to the database |
| `pipeline/sources.yaml` | The outlet list: country, region, ownership |
| `db/schema.sql` | Database tables, public read-only rules, and the story summary view |
| `web/` | The website: plain HTML/CSS/JS, no build step |
| `worker/index.js` | Small Cloudflare Worker script: story link previews and titles for WhatsApp/Google, sitemap, robots.txt, RSS feed (`/feed.xml`), and the Google fact-check search behind "Is this true?" |
| `.github/workflows/pipeline.yml` | Runs the pipeline every 30 minutes on GitHub Actions |

## Setup (one time)

1. **Supabase:** create a project. In the SQL editor, paste and run `db/schema.sql`.
2. **GitHub:** put this folder in a repository. Under Settings > Secrets and variables > Actions, add:
   - `DATABASE_URL`: Supabase > Connect > "Session pooler" connection string (with your database password).
   - `GOOGLE_FACTCHECK_API_KEY` (optional): a Google Cloud API key with the Fact Check Tools API enabled.
   Then open the Actions tab and run "News pipeline" once by hand.
3. **Website:** fill in `web/config.js` with the Supabase project URL and anon key (Settings > API). The anon key is safe to publish: the database only lets it read.
4. **Cloudflare:** create a Worker connected to this GitHub repository (deploy command `npx wrangler deploy`). `wrangler.jsonc` tells it to serve the `web` folder. Every push to `main` redeploys the site. Optional: add the secret `GOOGLE_FACTCHECK_API_KEY` to the Worker too, so "Is this true?" also searches Google's fact-check index.

## Testing locally

The pipeline was tested end to end against a local Postgres with pgvector, with a fake embedding model and fake articles. Real feed fetching is verified on the first GitHub Actions run.
