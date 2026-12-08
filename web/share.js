// Sharing: share buttons (WhatsApp first), and picture cards drawn in the browser
// that readers can post to WhatsApp Status, X or Instagram. No outside services, so it is free.
(function () {
  const SITE = "Newspaper Readers Square";
  const enc = encodeURIComponent;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function track(network) {
    // Counts nothing and sends nothing: a hook in case simple, privacy-friendly analytics are added later.
    document.dispatchEvent(new CustomEvent("nrs:share", { detail: { network } }));
  }

  // Row of share buttons. `text` is the message; the link is added after it.
  function buttons(url, text, { compact = false } = {}) {
    const wa = `https://wa.me/?text=${enc(`${text}\n${url}`)}`;
    const x = `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`;
    const fb = `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`;
    const id = "s" + Math.random().toString(36).slice(2, 8);
    if (compact) {
      return `<a class="share-mini wa" href="${esc(wa)}" target="_blank" rel="noopener" data-net="whatsapp" aria-label="Share on WhatsApp">Share on WhatsApp</a>`;
    }
    return `<div class="share" id="${id}" data-url="${esc(url)}" data-text="${esc(text)}">
      <span class="share-label">Share:</span>
      <a class="share-btn wa" href="${esc(wa)}" target="_blank" rel="noopener" data-net="whatsapp">WhatsApp</a>
      <a class="share-btn x" href="${esc(x)}" target="_blank" rel="noopener" data-net="x">X</a>
      <a class="share-btn fb" href="${esc(fb)}" target="_blank" rel="noopener" data-net="facebook">Facebook</a>
      <button type="button" class="share-btn copy" data-net="copy">Copy link</button>
    </div>`;
  }

  document.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-net]");
    if (!el) return;
    track(el.dataset.net);
    if (el.dataset.net === "copy") {
      const box = el.closest(".share");
      try { await navigator.clipboard.writeText(box.dataset.url); el.textContent = "Link copied"; }
      catch { prompt("Copy this link:", box.dataset.url); }
      setTimeout(() => (el.textContent = "Copy link"), 2000);
    }
  });

  // ---------- Picture cards ----------
  function wrap(ctx, text, maxWidth, maxLines) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w; } else line = test;
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…";
    }
    return lines;
  }

  // Draws a 1080 x 1080 card. opts: { kicker, headline, body, footer, theme }
  function drawCard(opts) {
    const t = opts.theme || (window.NRSDaily && NRSDaily.theme) || { bg: "#fbf3e4", ink: "#1b1f24", accent: "#0b6e4f", soft: "#eee" };
    const S = 1080, P = 80;
    const c = document.createElement("canvas");
    c.width = S; c.height = S;
    const ctx = c.getContext("2d");
    const font = (w, px) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = t.bg; ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = t.accent; ctx.fillRect(0, 0, S, 18);
    // soft circles for a bit of life, placed by date so every day looks different
    const seed = Math.floor(Date.now() / 86400000);
    ctx.fillStyle = t.soft; ctx.globalAlpha = 0.7;
    for (let i = 0; i < 3; i++) {
      const x = ((seed * (i + 3) * 97) % 700) + 300, y = ((seed * (i + 5) * 61) % 500) + 500, r = 90 + ((seed * (i + 7)) % 120);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // kicker
    ctx.font = font(800, 34);
    const kw = ctx.measureText(opts.kicker.toUpperCase()).width + 44;
    ctx.fillStyle = t.accent; roundRect(ctx, P, 90, kw, 64, 32); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(opts.kicker.toUpperCase(), P + 22, 123);
    // headline
    ctx.textBaseline = "alphabetic"; ctx.fillStyle = t.ink;
    let size = 64, lines;
    do { ctx.font = font(800, size); lines = wrap(ctx, opts.headline, S - 2 * P, 7); size -= 4; }
    while (lines.length * size * 1.25 > 500 && size > 40);
    let y = 250 + size;
    for (const l of lines) { ctx.fillText(l, P, y); y += size * 1.25 + 4; }
    // body
    if (opts.body) {
      ctx.font = font(500, 34); ctx.fillStyle = t.ink; ctx.globalAlpha = 0.85;
      y += 20;
      for (const l of wrap(ctx, opts.body, S - 2 * P, 3)) { ctx.fillText(l, P, y); y += 46; }
      ctx.globalAlpha = 1;
    }
    // footer band
    ctx.fillStyle = t.ink; ctx.fillRect(0, S - 150, S, 150);
    ctx.fillStyle = t.bg; ctx.font = font(800, 38); ctx.fillText(SITE, P, S - 85);
    ctx.font = font(500, 28); ctx.globalAlpha = 0.85; ctx.fillText(opts.footer || location.host, P, S - 42); ctx.globalAlpha = 1;
    return c;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // Phones: open the share sheet with the picture (WhatsApp Status, Instagram...). Computers: download it.
  async function shareCanvas(canvas, filename, text, url) {
    const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
    const file = new File([blob], filename, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], text: `${text}\n${url}` }); track("image-share"); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    track("image-download");
  }

  // ---------- Fact-check of the day (on the fact-checks page) ----------
  async function factCheckOfTheDay(el) {
    if (!el) return;
    const { supabaseUrl, supabaseAnonKey } = window.NRS_CONFIG;
    const get = (p) => fetch(`${supabaseUrl}/rest/v1/${p}`, { headers: { apikey: supabaseAnonKey } }).then((r) => (r.ok ? r.json() : []));
    const since = new Date(Date.now() - 3 * 86400000).toISOString();
    let pick = null;
    try {
      // Prefer a rated claim (from Google's fact-check index), else the newest fact-checker article tied to a story in the news.
      const [rated, articles] = await Promise.all([
        get(`fact_checks?review_date=gte.${since}&select=claim_text,claimant,publisher,rating,review_url,review_date&order=review_date.desc&limit=5`).catch(() => []),
        get(`fact_check_articles?published_at=gte.${since}&select=title,snippet,url,publisher,published_at,story_id&order=published_at.desc&limit=40`).catch(() => []),
      ]);
      if (rated.length) {
        const r = rated[0];
        pick = { headline: `"${r.claim_text}"`, body: `${r.publisher} rated this: ${r.rating}`, publisher: r.publisher, url: r.review_url };
      } else if (articles.length) {
        const a = articles.find((x) => x.story_id) || articles[0];
        pick = { headline: a.title, body: `Checked by ${a.publisher}`, publisher: a.publisher, url: a.url };
      }
    } catch { /* leave empty */ }
    if (!pick) { el.hidden = true; return; }
    const pageUrl = `${location.origin}/factchecks`;
    const msg = `Fact-check of the day: ${pick.headline.replace(/^"|"$/g, "")} (${pick.body}). Read it before you forward it.`;
    el.innerHTML = `<div class="fcotd card">
      <div class="fcotd-kicker">Fact-check of the day</div>
      <h2><a href="${esc(pick.url)}" target="_blank" rel="noopener">${esc(pick.headline)}</a></h2>
      <p class="meta">${esc(pick.body)}. Read the fact-checker's own article for the full evidence.</p>
      <div class="fcotd-actions">
        <button type="button" class="share-btn wa" id="fcotd-image">Share as picture</button>
        ${buttons(pageUrl, msg)}
      </div>
      <p class="meta small">"Share as picture" opens your phone's share menu, so you can post it to WhatsApp Status or Instagram. On a computer it downloads the picture.</p>
    </div>`;
    document.getElementById("fcotd-image").addEventListener("click", () => {
      const canvas = drawCard({ kicker: "Fact-check of the day", headline: pick.headline, body: pick.body, footer: `Read the full check: ${location.host}/factchecks` });
      shareCanvas(canvas, "fact-check-of-the-day.png", msg, pageUrl);
    });
  }

  // Picture card for one story ("how the world covers it").
  function storyCard(story, regionsLabel) {
    return drawCard({
      kicker: "Every side",
      headline: story.title,
      body: `Covered by ${story.article_count} outlets${regionsLabel ? ` in ${regionsLabel}` : ""}. See how each side reports it.`,
      footer: `${location.host}/story?id=${story.id}`,
    });
  }

  window.NRSShare = { buttons, drawCard, shareCanvas, storyCard, factCheckOfTheDay };
})();
