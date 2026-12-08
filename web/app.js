// Newspaper Readers Square: front-end. No build step; talks to Supabase's REST API with the public read-only key.
const REGIONS = {
  africa: { label: "Africa", color: "#0b6e4f" },
  europe: { label: "Europe", color: "#3b5ba5" },
  north_america: { label: "North America", color: "#b5443b" },
  latin_america: { label: "Latin America", color: "#d08c1f" },
  middle_east: { label: "Middle East", color: "#7a4fa0" },
  asia: { label: "Asia", color: "#c2476f" },
  oceania: { label: "Oceania", color: "#2a8fa3" },
  global: { label: "Global wires", color: "#6b6b6b" },
  other: { label: "Other outlets", color: "#b9bec5" },
};
const OWNERSHIP = { public: "Public broadcaster", private: "Privately owned", state: "State-controlled", nonprofit: "Non-profit" };
const WEIGHTS = { less: 0.3, normal: 1, more: 3 };
const PREF_KEY = "nrs.regionPrefs.v1";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : "#"; } catch { return "#"; }
}
function ago(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

async function api(path) {
  const { supabaseUrl, supabaseAnonKey } = window.NRS_CONFIG;
  const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    headers: { apikey: supabaseAnonKey },
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

// ---------- Region preferences (saved in this browser only) ----------
function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; }
}
function savePrefs(p) { localStorage.setItem(PREF_KEY, JSON.stringify(p)); }

function renderPrefs(container, onChange) {
  const prefs = loadPrefs();
  container.innerHTML = Object.entries(REGIONS).map(([key, r]) => `
    <label><span><i style="background:${r.color};display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px"></i>${r.label}</span>
      <select data-region="${key}">
        ${["less", "normal", "more"].map((w) => `<option value="${w}" ${(prefs[key] || "normal") === w ? "selected" : ""}>${w[0].toUpperCase() + w.slice(1)}</option>`).join("")}
      </select></label>`).join("");
  container.querySelectorAll("select").forEach((sel) => sel.addEventListener("change", () => {
    const p = loadPrefs(); p[sel.dataset.region] = sel.value; savePrefs(p); onChange();
  }));
}

// ---------- Shared pieces ----------
function spreadBar(regions) {
  const total = Object.values(regions).reduce((a, b) => a + b, 0) || 1;
  const keys = Object.keys(REGIONS).filter((k) => regions[k]);
  return `<div class="bar" role="img" aria-label="Coverage by region">${keys.map((k) =>
    `<span style="width:${(regions[k] / total) * 100}%;background:${REGIONS[k].color}"></span>`).join("")}</div>
    <div class="legend">${keys.map((k) => `<span><i style="background:${REGIONS[k].color}"></i>${REGIONS[k].label} ${regions[k]}</span>`).join("")}</div>`;
}
function blindSpot(regions, count) {
  const known = Object.keys(regions).filter((k) => k !== "other" && k !== "global");
  return count >= 3 && known.length === 1 ? REGIONS[known[0]].label : null;
}

// ---------- Sharing ----------
function regionNames(regions) {
  const names = Object.keys(regions || {}).filter((k) => k !== "other" && k !== "global" && REGIONS[k]).map((k) => REGIONS[k].label);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "";
}
function shareText(s) {
  const where = regionNames(s.regions);
  return `${s.title}\n\nSee how ${s.article_count} outlet${s.article_count === 1 ? "" : "s"}${where ? ` in ${where}` : ""} cover it, side by side, on Newspaper Readers Square:`;
}

// ---------- Section tabs (Top stories / Business, with Nigeria and Global filters) ----------
function renderSectionTabs(el, section, scope) {
  if (!el) return;
  const tab = (href, label, on) => `<a href="${href}" class="tab${on ? " on" : ""}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  el.innerHTML = `<nav class="tabs" aria-label="Sections">
      ${tab("/", "Top stories", section === "top")}
      ${tab("/?section=business", "Business", section === "business")}
    </nav>
    ${section === "business" ? `<nav class="tabs sub" aria-label="Business filter">
      ${tab("/?section=business", "All business", scope === "all")}
      ${tab("/?section=business&scope=nigeria", "Nigeria", scope === "nigeria")}
      ${tab("/?section=business&scope=global", "Global", scope === "global")}
    </nav>` : ""}`;
}

// ---------- Home page ----------
async function initHome() {
  const list = document.getElementById("stories");
  const prefBox = document.getElementById("prefs");
  let stories = [];
  const params = new URLSearchParams(location.search);
  const section = params.get("section") === "business" ? "business" : "top";
  const scope = ["nigeria", "global"].includes(params.get("scope")) ? params.get("scope") : "all";
  renderSectionTabs(document.getElementById("sections"), section, scope);
  const inView = (s) => {
    if (section !== "business") return true;
    const isBusiness = (s.business_count || 0) > 0 && s.business_count * 3 >= s.article_count;
    if (!isBusiness) return false;
    if (scope === "nigeria") return (s.nigeria_count || 0) > 0;
    if (scope === "global") return s.article_count > (s.nigeria_count || 0);
    return true;
  };
  const draw = () => {
    const prefs = loadPrefs();
    const scored = stories.filter(inView).map((s) => {
      const weighted = Object.entries(s.regions).reduce((sum, [k, n]) => sum + n * WEIGHTS[prefs[k] || "normal"], 0);
      const hours = (Date.now() - new Date(s.last_seen)) / 3600000;
      return { ...s, score: weighted / Math.pow(hours + 2, 1.3) };
    }).sort((a, b) => b.score - a.score).slice(0, 60);
    list.innerHTML = scored.length ? scored.map((s) => {
      const bs = blindSpot(s.regions, s.article_count);
      const tile = window.NRSDaily ? NRSDaily.storyTile(s, REGIONS) : "";
      return `<article class="card story-card">${tile}<div class="story-body">
        <h2><a href="story.html?id=${encodeURIComponent(s.id)}">${esc(s.title)}</a></h2>
        <div class="meta">${s.article_count} outlet${s.article_count === 1 ? "" : "s"} · updated ${ago(s.last_seen)}${window.NRSShare ? ` · ${NRSShare.buttons(`${location.origin}/story?id=${s.id}`, shareText(s), { compact: true })}` : ""}</div>
        ${spreadBar(s.regions)}
        <div style="margin-top:8px">
          ${s.fact_check_count ? `<span class="badge fc">Claim rated by fact-checkers</span>` : ""}
          ${!s.fact_check_count && s.related_fact_check_count ? `<span class="badge fc">Related fact-check</span>` : ""}
          ${bs ? `<span class="badge blind">Only covered in ${esc(bs)}</span>` : ""}
        </div></div></article>`;
    }).join("") : `<p class="empty">${section === "business" ? "No business stories in this view yet." : "No stories yet."} The news job runs every 30 minutes.</p>`;
  };
  renderPrefs(prefBox, draw);
  try {
    stories = await api("story_summaries?select=*&order=last_seen.desc&limit=300");
    const hero = document.getElementById("hero");
    if (hero && window.NRSDaily) {
      const ranked = [...stories].sort((a, b) => b.article_count - a.article_count);
      NRSDaily.renderHero(hero, ranked, REGIONS);
    }
    draw();
  } catch (e) {
    list.innerHTML = `<p class="empty">Could not load stories: ${esc(e.message)}</p>`;
  }
}

// ---------- Story page ----------
async function initStory() {
  const root = document.getElementById("story");
  const id = Number(new URLSearchParams(location.search).get("id"));
  if (!Number.isInteger(id)) { root.innerHTML = `<p class="empty">Story not found.</p>`; return; }
  try {
    const [[story], articles, checks, related] = await Promise.all([
      api(`story_summaries?id=eq.${id}&select=*`),
      api(`articles?story_id=eq.${id}&select=title,url,snippet,published_at,source_domain,sources(name,region,ownership,country,leaning,leaning_reason)&order=published_at.asc`),
      api(`fact_checks?story_id=eq.${id}&select=*&order=review_date.desc.nullslast`),
      api(`fact_check_articles?story_id=eq.${id}&select=title,url,publisher,published_at&order=published_at.desc&limit=10`).catch(() => []),
    ]);
    if (!story) { root.innerHTML = `<p class="empty">This story is older than 3 days or does not exist.</p>`; return; }
    document.title = `${story.title} · Newspaper Readers Square`;
    const prefs = loadPrefs();
    const groups = {};
    for (const a of articles) (groups[a.sources?.region || "other"] ||= []).push(a);
    const order = Object.keys(REGIONS).filter((k) => groups[k])
      .sort((a, b) => WEIGHTS[prefs[b] || "normal"] - WEIGHTS[prefs[a] || "normal"]);
    const bs = blindSpot(story.regions, story.article_count);
    root.innerHTML = `
      ${window.NRSDaily ? `<div style="float:right;margin:0 0 12px 16px">${NRSDaily.storyTile(story, REGIONS, 110)}</div>` : ""}
      <h1 style="margin-top:0">${esc(story.title)}</h1>
      <div class="meta">${story.article_count} outlets · first seen ${ago(story.first_seen)}</div>
      ${spreadBar(story.regions)}
      ${bs ? `<p><span class="badge blind">Only covered in ${esc(bs)}</span> Outlets elsewhere have not reported this yet.</p>` : ""}
      ${window.NRSShare ? `${NRSShare.buttons(`${location.origin}/story?id=${story.id}`, shareText(story))}
        <button type="button" class="share-btn" id="story-image">Share as picture</button>` : ""}
      <h2>Fact-checks</h2>
      ${checks.length ? checks.map((c) => `
        <div class="card factcheck">
          <div><strong>${esc(c.publisher)}</strong> rated this claim: <strong>${esc(c.rating)}</strong></div>
          <div style="margin:6px 0">"${esc(c.claim_text)}"${c.claimant ? ` <span class="meta">(claimed by ${esc(c.claimant)})</span>` : ""}</div>
          <a href="${safeUrl(c.review_url)}" target="_blank" rel="noopener">Read the fact-check</a>
        </div>`).join("") : ""}
      ${related.length ? `<p class="meta">These fact-checks look related to this story. They were matched automatically, so read them to see exactly which claim was checked.</p>` + related.map((r) => `
        <div class="card factcheck">
          <div class="meta">${esc(r.publisher)} · ${ago(r.published_at)}</div>
          <a href="${safeUrl(r.url)}" target="_blank" rel="noopener"><strong>${esc(r.title)}</strong></a>
        </div>`).join("") : ""}
      ${!checks.length && !related.length ? `<p class="empty">No published fact-check found for this story yet. That is not a verdict either way.</p>` : ""}
      <h2>How outlets are covering it</h2>
      ${order.map((k) => `<section class="region card"><h3 style="margin-top:0">${REGIONS[k].label}</h3>
        ${groups[k].map((a) => `<div class="article">
          <a href="${safeUrl(a.url)}" target="_blank" rel="noopener"><strong>${esc(a.title)}</strong></a>
          <div class="meta">${esc(a.sources?.name || a.source_domain)}${a.sources ? ` · ${esc(a.sources.country)} · ${esc(OWNERSHIP[a.sources.ownership] || a.sources.ownership)}` : ""} · ${ago(a.published_at)}</div>
          ${a.snippet ? `<div>${esc(a.snippet)}</div>` : ""}
        </div>`).join("")}</section>`).join("")}`;
    const imgBtn = document.getElementById("story-image");
    if (imgBtn) imgBtn.addEventListener("click", () => {
      const names = regionNames(story.regions);
      NRSShare.shareCanvas(NRSShare.storyCard(story, names), "every-side.png", shareText(story), `${location.origin}/story?id=${story.id}`);
    });
  } catch (e) {
    root.innerHTML = `<p class="empty">Could not load this story: ${esc(e.message)}</p>`;
  }
}

// ---------- Fact-checks page ----------
async function initFactChecks() {
  const root = document.getElementById("factchecks");
  try {
    const rows = await api("fact_check_articles?select=title,url,publisher,published_at,story_id,stories(title)&order=published_at.desc&limit=80");
    const pubs = [...new Set(rows.map((r) => r.publisher))].sort();
    const filter = new URLSearchParams(location.search).get("by");
    const shown = filter ? rows.filter((r) => r.publisher === filter) : rows;
    root.innerHTML = `<nav class="tabs sub" aria-label="Fact-checker">
        <a class="tab${filter ? "" : " on"}" href="/factchecks">All</a>
        ${pubs.map((p) => `<a class="tab${p === filter ? " on" : ""}" href="/factchecks?by=${encodeURIComponent(p)}">${esc(p)}</a>`).join("")}
      </nav>` + (shown.length ? shown.map((r) => `
      <div class="card factcheck">
        <div class="meta">${esc(r.publisher)} · ${ago(r.published_at)}</div>
        <a href="${safeUrl(r.url)}" target="_blank" rel="noopener"><strong>${esc(r.title)}</strong></a>
        ${r.story_id && r.stories ? `<div class="meta" style="margin-top:6px">Possibly related story: <a href="/story?id=${encodeURIComponent(r.story_id)}">${esc(r.stories.title)}</a></div>` : ""}
      </div>`).join("") : `<p class="empty">No fact-checks collected yet. They are gathered every 30 minutes.</p>`);
  } catch (e) {
    root.innerHTML = `<p class="empty">Could not load fact-checks: ${esc(e.message)}</p>`;
  }
}

window.NRS = { initHome, initStory, initFactChecks };
