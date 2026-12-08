// Cloudflare Worker for Newspaper Readers Square.
// Most requests are plain static files from ./web and never reach this code.
// Only the routes listed under "run_worker_first" in wrangler.jsonc come here, so that
// link previews (WhatsApp, X, Facebook) and Google see a real title and description for each story,
// and so the site can offer a sitemap, an RSS feed and the "Is this true?" search.

const SITE_NAME = "Newspaper Readers Square";
const TAGLINE = "Every side of the news, with independent fact-checks.";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function db(env, path) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: env.SUPABASE_KEY },
    cf: { cacheTtl: 120, cacheEverything: true },
  });
  if (!res.ok) throw new Error(`database ${res.status}`);
  return res.json();
}

// ---------- Story pages: put the story's own title and description in the HTML ----------
async function storyPage(request, env, url) {
  const page = await env.ASSETS.fetch(new Request(new URL("/story", url), request));
  const id = Number(url.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return page;
  let story, articles;
  try {
    [[story], articles] = await Promise.all([
      db(env, `stories?id=eq.${id}&select=id,title,article_count,first_seen,last_seen`),
      db(env, `articles?story_id=eq.${id}&select=title,url,source_domain,sources(name,region)&order=published_at.asc&limit=40`),
    ]);
  } catch {
    return page;
  }
  if (!story) return page;
  const regions = [...new Set(articles.map((a) => a.sources?.region).filter((r) => r && r !== "global"))];
  const outlets = [...new Set(articles.map((a) => a.sources?.name || a.source_domain))];
  const title = `${story.title} · ${SITE_NAME}`;
  const desc = `How ${story.article_count} outlet${story.article_count === 1 ? "" : "s"}` +
    (regions.length > 1 ? ` across ${regions.length} regions` : "") +
    ` cover this story` + (outlets.length ? `, including ${outlets.slice(0, 3).join(", ")}` : "") +
    `. See every side, plus any independent fact-checks.`;
  const canonical = `${url.origin}/story?id=${id}`;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "WebPage", name: story.title, description: desc, url: canonical,
    datePublished: story.first_seen, dateModified: story.last_seen,
    publisher: { "@type": "Organization", name: SITE_NAME },
  };
  // A plain list of headlines for search engines and readers without JavaScript; the page script replaces it.
  const fallback = `<h1>${esc(story.title)}</h1><p class="meta">${esc(desc)}</p>` +
    articles.slice(0, 20).map((a) => `<div class="article"><a href="${esc(a.url)}" rel="noopener">${esc(a.title)}</a>` +
      `<div class="meta">${esc(a.sources?.name || a.source_domain)}</div></div>`).join("");
  return withMeta(page, { title, desc, canonical, image: `${url.origin}/og-image.png`, type: "article", jsonLd, fallback, fallbackId: "story" });
}

function withMeta(page, m) {
  const head = [
    `<link rel="canonical" href="${esc(m.canonical)}">`,
    `<meta property="og:site_name" content="${SITE_NAME}">`,
    `<meta property="og:type" content="${m.type || "website"}">`,
    `<meta property="og:title" content="${esc(m.title)}">`,
    `<meta property="og:description" content="${esc(m.desc)}">`,
    `<meta property="og:url" content="${esc(m.canonical)}">`,
    `<meta property="og:image" content="${esc(m.image)}">`,
    `<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    m.jsonLd ? `<script type="application/ld+json">${JSON.stringify(m.jsonLd).replace(/</g, "\\u003c")}</script>` : "",
  ].join("");
  let rw = new HTMLRewriter()
    .on("title", { element(el) { el.setInnerContent(m.title); } })
    .on('meta[name="description"]', { element(el) { el.setAttribute("content", m.desc); } })
    .on("head", { element(el) { el.append(head, { html: true }); } });
  if (m.fallback) rw = rw.on(`#${m.fallbackId}`, { element(el) { el.setInnerContent(m.fallback, { html: true }); } });
  const res = rw.transform(page);
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  return out;
}

// ---------- Sitemap, robots.txt and RSS feed ----------
async function sitemap(env, url) {
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  let stories = [];
  try {
    stories = await db(env, `stories?last_seen=gte.${since}&article_count=gte.2&select=id,last_seen&order=last_seen.desc&limit=2000`);
  } catch { /* still list the main pages */ }
  const fixed = ["/", "/?section=business", "/factchecks", "/check", "/digest", "/method"];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    fixed.map((p) => `<url><loc>${esc(url.origin + p)}</loc></url>`).join("\n") + "\n" +
    stories.map((s) => `<url><loc>${esc(`${url.origin}/story?id=${s.id}`)}</loc><lastmod>${esc(s.last_seen)}</lastmod></url>`).join("\n") +
    `\n</urlset>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=1800" } });
}

function robots(url) {
  return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${url.origin}/sitemap.xml\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" },
  });
}

// Top stories of the last day, most widely covered first. Email services can turn this into a daily digest.
async function feed(env, url) {
  const since = new Date(Date.now() - 86400000).toISOString();
  let stories = [];
  try {
    stories = await db(env, `story_summaries?last_seen=gte.${since}&select=id,title,article_count,first_seen,regions&order=article_count.desc&limit=10`);
  } catch { /* empty feed */ }
  const REGION = { africa: "Africa", europe: "Europe", north_america: "North America", latin_america: "Latin America",
    middle_east: "Middle East", asia: "Asia", oceania: "Oceania", global: "global wires", other: "other outlets" };
  const items = stories.map((s) => {
    const link = `${url.origin}/story?id=${s.id}`;
    const spread = Object.entries(s.regions || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${REGION[k] || k} ${n}`).join(", ");
    return `<item><title>${esc(s.title)}</title><link>${esc(link)}</link><guid isPermaLink="true">${esc(link)}</guid>` +
      `<pubDate>${new Date(s.first_seen).toUTCString()}</pubDate>` +
      `<description>${esc(`Covered by ${s.article_count} outlets (${spread}). See how each side reports it, plus any independent fact-checks.`)}</description></item>`;
  }).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>` +
    `<title>${SITE_NAME}: top stories</title><link>${esc(url.origin)}/</link><description>${TAGLINE}</description><language>en</language>` +
    `<atom:link href="${esc(url.origin)}/feed.xml" rel="self" type="application/rss+xml"/>\n${items}\n</channel></rss>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=900" } });
}

// ---------- "Is this true?": search Google's index of published fact-checks ----------
// Needs the free GOOGLE_FACTCHECK_API_KEY secret in Cloudflare. Without it this returns an empty list
// and the page still searches the fact-checks we collect ourselves.
async function claimSearch(env, url) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 300);
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=600" },
  });
  if (!q) return json({ claims: [] });
  if (!env.GOOGLE_FACTCHECK_API_KEY) return json({ claims: [], unavailable: true });
  const api = new URL("https://factchecktools.googleapis.com/v1alpha1/claims:search");
  api.searchParams.set("query", q);
  api.searchParams.set("pageSize", "10");
  api.searchParams.set("key", env.GOOGLE_FACTCHECK_API_KEY);
  try {
    const res = await fetch(api, { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (!res.ok) return json({ claims: [], unavailable: true });
    const data = await res.json();
    const claims = (data.claims || []).flatMap((c) => (c.claimReview || []).map((r) => ({
      claim: c.text, claimant: c.claimant || null, publisher: r.publisher?.name || r.publisher?.site || "Fact-checker",
      rating: r.textualRating || "", url: r.url, date: r.reviewDate || c.claimDate || null, title: r.title || null,
    })));
    return json({ claims });
  } catch {
    return json({ claims: [], unavailable: true });
  }
}

// Main pages get site-wide preview tags too, so a shared home-page link looks good.
const PAGES = {
  "/": { file: "/", title: `${SITE_NAME}: every side of the news`, desc: TAGLINE },
  "/factchecks": { file: "/factchecks", title: `Latest fact-checks · ${SITE_NAME}`, desc: "The newest reviews from independent fact-checkers such as Africa Check, Dubawa and AFP Fact Check, linked to the stories they cover." },
  "/check": { file: "/check", title: `Is this true? · ${SITE_NAME}`, desc: "Paste a claim, rumour or link and see what independent fact-checkers have published about it." },
  "/digest": { file: "/digest", title: `Today's top stories, every side · ${SITE_NAME}`, desc: "The five most-covered stories of the day, with how each region reports them." },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
    try {
      if (path === "/story") return await storyPage(request, env, url);
      if (path === "/sitemap.xml") return await sitemap(env, url);
      if (path === "/robots.txt") return robots(url);
      if (path === "/feed.xml") return await feed(env, url);
      if (path === "/api/claims") return await claimSearch(env, url);
      const p = PAGES[path];
      if (p) {
        const page = await env.ASSETS.fetch(new Request(new URL(p.file, url), request));
        if (!page.ok) return page;
        const canonical = url.origin + (path === "/" ? "/" : path) + (path === "/" && url.searchParams.get("section") === "business" ? "?section=business" : "");
        return withMeta(page, { title: p.title, desc: p.desc, canonical, image: `${url.origin}/og-image.png` });
      }
    } catch { /* fall through to the plain file */ }
    return env.ASSETS.fetch(request);
  },
};
