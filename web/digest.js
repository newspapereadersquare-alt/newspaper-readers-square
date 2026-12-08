// Daily digest: the 5 most widely covered stories of the last 24 hours, with every side.
// Has a "Copy for WhatsApp" button so the day's digest can be pasted into the WhatsApp channel in one go.
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LABEL = { africa: "Africa", europe: "Europe", north_america: "N. America", latin_america: "Latin America",
    middle_east: "Middle East", asia: "Asia", oceania: "Oceania", global: "Wires", other: "Other" };

  function pickTop(stories, n) {
    // Most outlets first, with a bonus for stories covered in many regions.
    return stories.map((s) => {
      const regions = Object.keys(s.regions || {}).filter((k) => k !== "other" && k !== "global").length;
      return { ...s, nRegions: regions, rank: s.article_count * (1 + 0.25 * regions) };
    }).sort((a, b) => b.rank - a.rank).slice(0, n);
  }
  function spread(s) {
    return Object.entries(s.regions || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${LABEL[k] || k} ${n}`).join(" · ");
  }
  function whatsappText(top) {
    const date = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    return `*Newspaper Readers Square: top 5, ${date}*\nEvery side of the news, with independent fact-checks.\n\n` +
      top.map((s, i) => `*${i + 1}. ${s.title}*\n${s.article_count} outlets${s.nRegions > 1 ? ` in ${s.nRegions} regions` : ""}` +
        `${s.fact_check_count || s.related_fact_check_count ? " · fact-check available" : ""}\n${location.origin}/story?id=${s.id}`).join("\n\n") +
      `\n\nSomething doesn't look right? Check it: ${location.origin}/check`;
  }

  async function init() {
    const root = document.getElementById("digest");
    const cfg = window.NRS_CONFIG || {};
    const since = new Date(Date.now() - 86400000).toISOString();
    try {
      const r = await fetch(`${cfg.supabaseUrl}/rest/v1/story_summaries?last_seen=gte.${since}&article_count=gte.2&select=*&order=article_count.desc&limit=60`,
        { headers: { apikey: cfg.supabaseAnonKey } });
      if (!r.ok) throw new Error(`Request failed (${r.status})`);
      const top = pickTop(await r.json(), 5);
      if (!top.length) { root.innerHTML = `<p class="empty">No stories in the last 24 hours yet.</p>`; return; }
      const text = whatsappText(top);
      root.innerHTML = top.map((s, i) => `
        <article class="card">
          <h2><span class="digest-n">${i + 1}</span> <a href="/story?id=${encodeURIComponent(s.id)}">${esc(s.title)}</a></h2>
          <div class="meta">${s.article_count} outlets · ${esc(spread(s))}</div>
          ${s.fact_check_count || s.related_fact_check_count ? `<span class="badge fc">Fact-check available</span>` : ""}
        </article>`).join("") + `
        <div class="card">
          <strong>Share today's top 5</strong>
          <p class="meta">Copies the list as a ready-made WhatsApp message, with bold headlines and links.</p>
          <button type="button" class="share-btn wa" id="copy-wa">Copy for WhatsApp</button>
          <a class="share-btn wa" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Send on WhatsApp</a>
        </div>`;
      document.getElementById("copy-wa").addEventListener("click", async (e) => {
        try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied. Now paste it in WhatsApp"; }
        catch { prompt("Copy this text:", text); }
      });
    } catch (e) {
      root.innerHTML = `<p class="empty">Could not load the digest: ${esc(e.message)}</p>`;
    }
  }

  // "Get this every morning" links, shown only once the WhatsApp channel or email signup exists (set in config.js).
  function follow(el) {
    if (!el) return;
    const cfg = window.NRS_CONFIG || {};
    const links = [];
    if (cfg.whatsappChannel) links.push(`<a class="share-btn wa" href="${esc(cfg.whatsappChannel)}" target="_blank" rel="noopener">Follow our WhatsApp channel</a>`);
    if (cfg.emailSignup) links.push(`<a class="share-btn" href="${esc(cfg.emailSignup)}" target="_blank" rel="noopener">Get it by email</a>`);
    links.push(`<a class="share-btn" href="/feed.xml">RSS feed</a>`);
    el.innerHTML = `<div class="card follow"><strong>Get the top stories every morning</strong>
      <p class="meta">Every side of the day's biggest stories, free.</p>${links.join(" ")}</div>`;
  }
  window.NRSDigest = { init, follow };
})();
