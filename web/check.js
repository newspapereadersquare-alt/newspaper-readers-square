// "Is this true?": readers paste a claim, rumour or link and see what independent fact-checkers have published.
// We never give our own verdict. We only search fact-checks published by others.
(function () {
  const STOP = new Set(("the a an and or of to in on for with at by from as is are was were be been has have had it its this that these those " +
    "after before over under into about says said will would could should how why what who whom his her their our your they them than more most " +
    "not no yes but if so do does did just also can may might very really true false fake real news video photo image viral claim claims " +
    "shows show showing http https www com org net html amp").split(" "));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : "#"; } catch { return "#"; } };
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

  async function db(path) {
    const { supabaseUrl, supabaseAnonKey } = window.NRS_CONFIG;
    const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: { apikey: supabaseAnonKey } });
    return r.ok ? r.json() : [];
  }
  function keywords(text) {
    const seen = new Set();
    return (text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9]+/g) || [])
      .filter((w) => w.length >= 3 && !STOP.has(w) && !seen.has(w) && seen.add(w))
      .sort((a, b) => b.length - a.length).slice(0, 8);
  }
  function score(text, words) {
    const t = String(text || "").toLowerCase();
    return words.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0);
  }

  async function search(q) {
    let isUrl = false;
    try { isUrl = /^https?:$/.test(new URL(q).protocol); } catch { /* plain text */ }
    const words = keywords(isUrl ? decodeURIComponent(new URL(q).pathname).replace(/[-_/.]/g, " ") : q);
    const need = Math.min(2, words.length);
    const ors = (cols) => `or=(${cols.flatMap((c) => words.map((w) => `${c}.ilike.*${w}*`)).join(",")})`;
    const tasks = [
      words.length ? db(`fact_check_articles?${ors(["title", "snippet"])}&select=title,snippet,url,publisher,published_at&order=published_at.desc&limit=60`) : [],
      words.length ? db(`fact_checks?${ors(["claim_text"])}&select=claim_text,claimant,publisher,rating,review_url,review_date&limit=40`) : [],
      fetch(`/api/claims?q=${encodeURIComponent(isUrl ? words.join(" ") : q)}`).then((r) => (r.ok ? r.json() : { claims: [] })).catch(() => ({ claims: [] })),
      isUrl ? db(`articles?url=eq.${encodeURIComponent(q)}&select=story_id,title`) : [],
      isUrl ? db(`fact_check_articles?url=eq.${encodeURIComponent(q)}&select=title,url,publisher,published_at`) : [],
    ];
    const [fca, fc, google, knownArticle, isFactCheck] = await Promise.all(tasks.map((p) => Promise.resolve(p).catch(() => [])));
    const results = [];
    for (const c of google.claims || []) results.push({ kind: "rated", claim: c.claim, claimant: c.claimant, publisher: c.publisher, rating: c.rating, url: c.url, date: c.date, s: 99 });
    for (const c of fc) {
      const s = score(c.claim_text, words);
      if (s >= need) results.push({ kind: "rated", claim: c.claim_text, claimant: c.claimant, publisher: c.publisher, rating: c.rating, url: c.review_url, date: c.review_date, s });
    }
    for (const a of fca) {
      const s = score(`${a.title} ${a.snippet || ""}`, words);
      if (s >= need) results.push({ kind: "article", title: a.title, snippet: a.snippet, publisher: a.publisher, url: a.url, date: a.published_at, s });
    }
    const seen = new Set();
    const unique = results.sort((a, b) => b.s - a.s || new Date(b.date || 0) - new Date(a.date || 0))
      .filter((r) => !seen.has(r.url) && seen.add(r.url)).slice(0, 15);
    return { unique, knownArticle: knownArticle[0], isFactCheck: isFactCheck[0], googleOff: !!google.unavailable };
  }

  function render(out, q, r) {
    const parts = [];
    if (r.isFactCheck) parts.push(`<div class="card factcheck"><strong>This link is itself a fact-check</strong> by ${esc(r.isFactCheck.publisher)}. <a href="${safeUrl(r.isFactCheck.url)}" target="_blank" rel="noopener">Open it</a>.</div>`);
    if (r.knownArticle?.story_id) parts.push(`<div class="card"><strong>We are tracking this story.</strong> <a href="/story?id=${encodeURIComponent(r.knownArticle.story_id)}">See how other outlets around the world report it</a>.</div>`);
    if (r.unique.length) {
      parts.push(`<p class="meta">${r.unique.length} published fact-check${r.unique.length === 1 ? "" : "s"} may match. These are matched by keywords, so open each one to check it is about the same claim.</p>`);
      parts.push(r.unique.map((x) => x.kind === "rated" ? `
        <div class="card factcheck">
          <div class="meta">${esc(x.publisher)}${x.date ? ` · ${day(x.date)}` : ""}</div>
          <div style="margin:4px 0">"${esc(x.claim)}"${x.claimant ? ` <span class="meta">(claimed by ${esc(x.claimant)})</span>` : ""}</div>
          <div>Their rating: <strong>${esc(x.rating)}</strong></div>
          <a href="${safeUrl(x.url)}" target="_blank" rel="noopener">Read the fact-check</a>
        </div>` : `
        <div class="card factcheck">
          <div class="meta">${esc(x.publisher)}${x.date ? ` · ${day(x.date)}` : ""}</div>
          <a href="${safeUrl(x.url)}" target="_blank" rel="noopener"><strong>${esc(x.title)}</strong></a>
          ${x.snippet ? `<div class="meta" style="margin-top:4px">${esc(x.snippet.slice(0, 220))}</div>` : ""}
        </div>`).join(""));
    } else {
      parts.push(`<div class="card"><strong>No published fact-check found for this yet.</strong>
        <p>That is not a verdict either way. It may simply not have been checked. Before you forward it:</p>
        <ul><li>Look for the same news from at least two outlets you trust.</li>
        <li>Check the date: old photos and videos are often reshared as new.</li>
        <li>Be careful with messages that push you to "forward to everyone".</li></ul>
        <p>You can also ask a fact-checker to look into it, for example <a href="https://dubawa.org" target="_blank" rel="noopener">Dubawa</a>, <a href="https://africacheck.org" target="_blank" rel="noopener">Africa Check</a> or <a href="https://factcheckhub.com" target="_blank" rel="noopener">FactCheckHub</a>.</p></div>`);
    }
    const share = `${location.origin}/check`;
    parts.push(window.NRSShare ? `<p class="meta">Got a friend who forwards everything?</p>${NRSShare.buttons(share, "Before you forward a message, check it here. It searches fact-checks from Dubawa, Africa Check, AFP and more:")}` : "");
    out.innerHTML = parts.join("");
  }

  function init() {
    const form = document.getElementById("check-form");
    const input = document.getElementById("check-q");
    const out = document.getElementById("check-results");
    const run = async (q) => {
      q = q.trim();
      if (!q) return;
      out.innerHTML = `<p class="empty">Searching fact-checks…</p>`;
      try { render(out, q, await search(q)); }
      catch (e) { out.innerHTML = `<p class="empty">Search failed: ${esc(e.message)}. Please try again.</p>`; }
    };
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = input.value;
      history.replaceState(null, "", `/check?q=${encodeURIComponent(q.trim())}`);
      run(q);
    });
    const q = new URLSearchParams(location.search).get("q");
    if (q) { input.value = q; run(q); }
  }
  window.NRSCheck = { init };
})();
