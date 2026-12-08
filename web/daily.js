// Daily graphics: everything here is drawn in the browser from today's stories, so it is free,
// copyright-safe, and different every day. The theme is picked by date, so everyone sees the same one.
(function () {
  const THEMES = [
    { name: "Harmattan", bg: "#fbf3e4", ink: "#3d2a14", accent: "#c8642b", soft: "#f0d9b5" },
    { name: "Lagoon", bg: "#e9f5f3", ink: "#0f3a36", accent: "#0b7a6e", soft: "#bfe3dc" },
    { name: "Indigo", bg: "#eef0fa", ink: "#1d2350", accent: "#4655c8", soft: "#cfd4f3" },
    { name: "Savannah", bg: "#f5f3e6", ink: "#33331a", accent: "#7a8a1f", soft: "#dfe0b8" },
    { name: "Hibiscus", bg: "#fbecef", ink: "#4a1424", accent: "#c23a63", soft: "#f2c6d3" },
    { name: "Sahara night", bg: "#1e2233", ink: "#eef0f7", accent: "#f0b44c", soft: "#353b55" },
    { name: "Rainforest", bg: "#ecf4ea", ink: "#173a17", accent: "#2f8a3a", soft: "#c7e2c1" },
  ];
  // Stylised world layout (x, y on a 960 x 320 canvas), roughly where each region sits on a map,
  // spread out so the bubbles never overlap.
  const SPOTS = {
    north_america: [140, 95], latin_america: [270, 225], europe: [470, 80], africa: [500, 225],
    middle_east: [640, 150], asia: [790, 90], oceania: [850, 235],
  };
  const STOP = new Set(("the a an and or of to in on for with at by from as is are was were be has have had it its this that after " +
    "before over under into about says said new will would could how why what who his her their our your than more most first " +
    "last year years day days week live updates update news amid against says not out up off just ready form set back top " +
    "calls call wins win plan plans talks talk make makes made take takes gets get go goes back help near next still now " +
    "man woman men women people two three one some all can may also being man's why where when report reports here there " +
    "warns urges told tells seeks faces hits hit sparks spark over under after court".split(" ")));

  function dayIndex(d = new Date()) {
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
  }
  function rng(seed) { // small deterministic generator
    let s = seed >>> 0 || 1;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  }
  function hash(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

  const theme = THEMES[dayIndex() % THEMES.length];

  function applyTheme() {
    const r = document.documentElement.style;
    r.setProperty("--theme-bg", theme.bg); r.setProperty("--theme-ink", theme.ink);
    r.setProperty("--theme-accent", theme.accent); r.setProperty("--theme-soft", theme.soft);
    r.setProperty("--accent", theme.accent === "#f0b44c" ? "#0b6e4f" : theme.accent);
  }

  function topTopics(stories, n = 8) {
    // A topic must appear in at least two different stories, so one title-case headline can't fill the list.
    const counts = new Map();
    for (const s of stories.slice(0, 60)) {
      const seen = new Set();
      for (const w of s.title.match(/[A-Z][\p{L}'’-]+/gu) || []) {
        const k = w.replace(/['’]s$/, "");
        if (k.length < 3 || STOP.has(k.toLowerCase()) || seen.has(k)) continue;
        seen.add(k);
        const c = counts.get(k) || { stories: 0, weight: 0 };
        c.stories += 1; c.weight += s.article_count; counts.set(k, c);
      }
    }
    return [...counts.entries()].filter(([, c]) => c.stories >= 2)
      .sort((a, b) => b[1].weight - a[1].weight).slice(0, n).map(([w]) => w);
  }

  function heroSvg(stories, regionsMeta) {
    const W = 960, H = 320, rand = rng(dayIndex() * 7919);
    const x = (px) => px, y = (py) => py;
    const totals = {};
    const today = Date.now() - 24 * 3600 * 1000;
    for (const s of stories) {
      if (new Date(s.last_seen) < today) continue;
      for (const [k, v] of Object.entries(s.regions)) totals[k] = (totals[k] || 0) + v;
    }
    const max = Math.max(1, ...Object.keys(SPOTS).map((k) => totals[k] || 0));
    // Background: a dotted globe grid, jittered by the day's seed.
    let dots = "";
    for (let gx = 12; gx < W; gx += 24) for (let gy = 12; gy < H; gy += 24) {
      const r = 1 + rand() * 1.6;
      dots += `<circle cx="${gx + (rand() - 0.5) * 6}" cy="${gy + (rand() - 0.5) * 6}" r="${r.toFixed(1)}" fill="${theme.soft}"/>`;
    }
    // Connecting arcs between the busiest regions.
    const busy = Object.keys(SPOTS).filter((k) => totals[k]).sort((a, b) => totals[b] - totals[a]).slice(0, 5);
    let arcs = "";
    for (let i = 0; i < busy.length; i++) for (let j = i + 1; j < busy.length; j++) {
      const [x1, y1] = [x(SPOTS[busy[i]][0]), y(SPOTS[busy[i]][1])], [x2, y2] = [x(SPOTS[busy[j]][0]), y(SPOTS[busy[j]][1])];
      const mx = (x1 + x2) / 2, my = Math.min(y1, y2) - 40 - rand() * 30;
      arcs += `<path d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" fill="none" stroke="${theme.accent}" stroke-opacity=".25" stroke-width="1.5"/>`;
    }
    const bubbles = Object.entries(SPOTS).map(([k, [lon, lat]]) => {
      const n = totals[k] || 0, r = 8 + Math.sqrt(n / max) * 34, cx = x(lon), cy = y(lat);
      const col = regionsMeta[k].color;
      return `<g><circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="${col}" fill-opacity=".22" stroke="${col}" stroke-width="2"/>
        <circle cx="${cx}" cy="${cy}" r="3" fill="${col}"/>
        <text x="${cx}" y="${cy + r + 16}" text-anchor="middle" font-size="13" font-weight="600" fill="${theme.ink}">${regionsMeta[k].label}</text>
        <text x="${cx}" y="${cy + r + 31}" text-anchor="middle" font-size="12" fill="${theme.ink}" fill-opacity=".7">${n} report${n === 1 ? "" : "s"}</text></g>`;
    }).join("");
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Where today's news coverage is coming from, by region" style="width:100%;height:auto;display:block">
      <rect width="100%" height="100%" fill="${theme.bg}"/>${dots}${arcs}${bubbles}</svg>`;
  }

  function renderHero(el, stories, regionsMeta) {
    const topics = topTopics(stories);
    const date = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    el.innerHTML = `<section class="hero">
      <div class="hero-head"><div><div class="hero-date">${date}</div>
        <h1 class="hero-title">Where today's news is coming from</h1></div>
        <div class="hero-theme">Today's theme: ${theme.name}</div></div>
      ${heroSvg(stories, regionsMeta)}
      ${topics.length ? `<div class="hero-topics"><span>In the news today:</span> ${topics.map((t) => `<span class="topic">${t.replace(/[<>&"]/g, "")}</span>`).join("")}</div>` : ""}
    </section>`;
  }

  // A small generative tile for each story, seeded by its id, coloured by its regions.
  function storyTile(story, regionsMeta, size = 72) {
    const rand = rng(hash(story.id) ^ dayIndex());
    const cols = Object.entries(story.regions).sort((a, b) => b[1] - a[1]).map(([k]) => (regionsMeta[k] || regionsMeta.other).color);
    if (!cols.length) cols.push(theme.accent);
    const shapes = [];
    const kind = hash(story.id) % 3;
    for (let i = 0; i < 9; i++) {
      const c = cols[i % cols.length], o = (0.35 + rand() * 0.5).toFixed(2);
      const cx = rand() * size, cy = rand() * size, r = 6 + rand() * size * 0.35;
      if (kind === 0) shapes.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}" fill-opacity="${o}"/>`);
      else if (kind === 1) shapes.push(`<rect x="${cx - r / 2}" y="${cy - r / 2}" width="${r}" height="${r}" transform="rotate(${rand() * 90} ${cx} ${cy})" fill="${c}" fill-opacity="${o}"/>`);
      else shapes.push(`<path d="M0,${cy} Q${size / 2},${cy - r} ${size},${cy + (rand() - 0.5) * r}" stroke="${c}" stroke-opacity="${o}" stroke-width="${3 + rand() * 6}" fill="none"/>`);
    }
    return `<svg class="tile" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><rect width="${size}" height="${size}" rx="10" fill="${theme.soft}"/>${shapes.join("")}</svg>`;
  }

  applyTheme();
  window.NRSDaily = { renderHero, storyTile, theme };
})();
