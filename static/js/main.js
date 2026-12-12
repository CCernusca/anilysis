const API_URL = "https://graphql.anilist.co";

// score(format: POINT_10_DECIMAL) returns every user's score on a 0–10 scale
// (e.g. 8.5), whatever scoring system they use on AniList. 0 means "not scored".
const QUERY = `
query ($userName: String) {
  MediaListCollection(userName: $userName, type: ANIME) {
    lists {
      entries {
        status
        score(format: POINT_10_DECIMAL)
        media {
          id
          siteUrl
          title { romaji english }
          format
          seasonYear
          episodes
          coverImage { medium }
          tags { name rank category isMediaSpoiler }
        }
      }
    }
  }
}`;

const SCORE_MAX = 10;

// ---------- DOM ----------
const form = document.getElementById("userForm");
const usernameInput = document.getElementById("username");
const cutoffInput = document.getElementById("cutoff");
const cutoffValue = document.getElementById("cutoffValue");
const dropdown = document.getElementById("statusDropdown");
const dropdownToggle = document.getElementById("statusToggle");
const statusSummary = document.getElementById("statusSummary");
const statusBoxes = [...document.querySelectorAll("#statusMenu input[type=checkbox]")];
const statusEl = document.getElementById("status");
const summaryEl = document.getElementById("summary");
const tagListEl = document.getElementById("tagList");
const sortControls = document.getElementById("sortControls");
const sortBySelect = document.getElementById("sortBy");
const sortDirButton = document.getElementById("sortDir");

// Default direction per sort key: names A→Z, numbers highest first.
const DEFAULT_DESC = { count: true, name: false, mu: true, sigma: true, n: true };
let sortDesc = DEFAULT_DESC[sortBySelect.value];

// All entries for the current user: [{ status, score, media }]
let entries = [];

// ---------- Fetching ----------
async function fetchUserAnime(userName) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { userName } }),
  });
  const json = await res.json();

  if (json.errors) {
    throw new Error(json.errors.map(e => e.message).join("; "));
  }

  // Flatten lists; custom lists can repeat the same anime, so dedupe by media id.
  const seen = new Map();
  for (const list of json.data.MediaListCollection.lists) {
    for (const entry of list.entries) {
      if (!seen.has(entry.media.id)) seen.set(entry.media.id, entry);
    }
  }
  return [...seen.values()];
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = usernameInput.value.trim();
  if (!name) return;

  setStatus(`Loading ${name}'s anime list…`);
  summaryEl.innerHTML = "";
  tagListEl.innerHTML = "";

  try {
    entries = await fetchUserAnime(name);
    setStatus(`Loaded ${entries.length} anime for ${name}.`);
    render();
  } catch (err) {
    entries = [];
    setStatus(`Error: ${err.message}`, true);
  }
});

// ---------- Statistics ----------

// Fits a normal distribution to a list of scores.
// Unscored entries (0) are ignored. σ is the population standard deviation.
function fitNormal(scores) {
  const xs = scores.filter(s => s > 0);
  const n = xs.length;
  if (n === 0) return { n, mu: null, sigma: null, scores: xs };

  const mu = xs.reduce((sum, x) => sum + x, 0) / n;
  const variance = xs.reduce((sum, x) => sum + (x - mu) ** 2, 0) / n;
  return { n, mu, sigma: Math.sqrt(variance), scores: xs };
}

function normalPdf(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
}

// ---------- Tallying ----------
function getSelectedStatuses() {
  return new Set(statusBoxes.filter(b => b.checked).map(b => b.value));
}

function tallyTags(filteredEntries, cutoff) {
  const tags = new Map(); // name -> { name, category, anime: [{title, url, rank, score}] }

  for (const { media, score, status } of filteredEntries) {
    const title = media.title.english || media.title.romaji;
    const info = {
      title, score, status,
      url: media.siteUrl,
      format: media.format,
      year: media.seasonYear,
      episodes: media.episodes,
      cover: media.coverImage?.medium,
    };
    for (const tag of media.tags) {
      if (tag.rank < cutoff) continue;
      if (!tags.has(tag.name)) {
        tags.set(tag.name, { name: tag.name, category: tag.category, anime: [] });
      }
      tags.get(tag.name).anime.push({ ...info, rank: tag.rank });
    }
  }

  const result = [...tags.values()];
  for (const tag of result) {
    tag.stats = fitNormal(tag.anime.map(a => a.score));
  }

  return result;
}

// ---------- Sorting ----------
function sortTags(tags, key, desc) {
  const dir = desc ? -1 : 1;
  const byCount = (a, b) => b.anime.length - a.anime.length;
  const byName = (a, b) => a.name.localeCompare(b.name);

  const primary = {
    count: (a, b) => a.anime.length - b.anime.length,
    name:  (a, b) => a.name.localeCompare(b.name),
    mu:    (a, b) => a.stats.mu - b.stats.mu,
    sigma: (a, b) => a.stats.sigma - b.stats.sigma,
    n:     (a, b) => a.stats.n - b.stats.n,
  }[key];

  // µ and σ don't exist for tags with no scored anime: those always go last.
  const needsStats = key === "mu" || key === "sigma";

  return tags.sort((a, b) => {
    if (needsStats) {
      const aMissing = a.stats.n === 0, bMissing = b.stats.n === 0;
      if (aMissing !== bMissing) return aMissing ? 1 : -1;
      if (aMissing) return byCount(a, b) || byName(a, b);
    }
    // Ties fall back to anime count, then name.
    return dir * primary(a, b) || byCount(a, b) || byName(a, b);
  });
}

// ---------- Distribution chart ----------
const CHART_W = 180;
const CHART_H = 44;
const CHART_PAD_X = 4;
const CURVE_TOP = 4;      // space above the tallest curve
const CURVE_BOTTOM = 34;  // baseline of the curves
const RUG_TOP = 37;       // score ticks sit below the baseline
const RUG_BOTTOM = 43;
const SAMPLES = 80;

const xScale = v => CHART_PAD_X + (v / SCORE_MAX) * (CHART_W - 2 * CHART_PAD_X);

function curvePath(mu, sigma, yMax) {
  const h = CURVE_BOTTOM - CURVE_TOP;
  let d = "";
  for (let i = 0; i <= SAMPLES; i++) {
    const v = (i / SAMPLES) * SCORE_MAX;
    const y = CURVE_BOTTOM - (normalPdf(v, mu, sigma) / yMax) * h;
    d += `${i === 0 ? "M" : "L"}${xScale(v).toFixed(1)},${y.toFixed(1)}`;
  }
  return d;
}

// Draws the tag's fitted normal curve over the user's overall curve (for comparison),
// with a tick for each actual score underneath.
function distributionSvg(stats, overall) {
  const hasTagCurve = stats.n >= 2 && stats.sigma > 0;
  const hasOverall = overall.n >= 2 && overall.sigma > 0;

  // Both curves share one y-scale per chart so their heights can be compared.
  const peaks = [];
  if (hasTagCurve) peaks.push(normalPdf(stats.mu, stats.mu, stats.sigma));
  if (hasOverall) peaks.push(normalPdf(overall.mu, overall.mu, overall.sigma));
  const yMax = Math.max(...peaks, 1e-9);

  let body = `<line class="axis" x1="${xScale(0)}" x2="${xScale(SCORE_MAX)}" y1="${CURVE_BOTTOM}" y2="${CURVE_BOTTOM}"/>`;

  if (hasOverall) {
    body += `<path class="curve-overall" d="${curvePath(overall.mu, overall.sigma, yMax)}"/>`;
  }
  if (hasTagCurve) {
    const d = curvePath(stats.mu, stats.sigma, yMax);
    body += `<path class="curve-fill" d="${d}L${xScale(SCORE_MAX)},${CURVE_BOTTOM}L${xScale(0)},${CURVE_BOTTOM}Z"/>`;
    body += `<path class="curve-tag" d="${d}"/>`;
  }
  if (stats.n > 0) {
    // µ marker (also the only marker when σ = 0 or n = 1, where no curve can be drawn)
    body += `<line class="mu-line" x1="${xScale(stats.mu)}" x2="${xScale(stats.mu)}" y1="${CURVE_TOP}" y2="${CURVE_BOTTOM}"/>`;
    for (const s of stats.scores) {
      body += `<line class="rug" x1="${xScale(s)}" x2="${xScale(s)}" y1="${RUG_TOP}" y2="${RUG_BOTTOM}"/>`;
    }
  }

  const tip = stats.n === 0
    ? "No scored anime with this tag"
    : `µ = ${stats.mu.toFixed(2)}, σ = ${stats.sigma.toFixed(2)}, n = ${stats.n} scored` +
      (hasOverall ? `\nAll anime: µ = ${overall.mu.toFixed(2)}, σ = ${overall.sigma.toFixed(2)}` : "");

  return `<svg class="dist" tabindex="0" viewBox="0 0 ${CHART_W} ${CHART_H}" width="${CHART_W}" height="${CHART_H}" role="img" aria-label="${escapeHtml(tip)}">
    <title>${escapeHtml(tip + "\nClick to enlarge")}</title>${body}</svg>`;
}

function statsText(stats) {
  if (stats.n === 0) return `<span class="muted">no scores</span>`;
  return `µ <b>${stats.mu.toFixed(2)}</b> · σ <b>${stats.sigma.toFixed(2)}</b>` +
         `<span class="muted"> · n ${stats.n}</span>`;
}

// ---------- Rendering ----------
function render() {
  if (!entries.length) return;

  const statuses = getSelectedStatuses();
  const cutoff = Number(cutoffInput.value);
  const filtered = entries.filter(e => statuses.has(e.status));
  const tags = sortTags(tallyTags(filtered, cutoff), sortBySelect.value, sortDesc);
  sortControls.hidden = false;
  const overall = fitNormal(filtered.map(e => e.score));

  const overallText = overall.n
    ? `All scored anime: µ ${overall.mu.toFixed(2)} · σ ${overall.sigma.toFixed(2)} · n ${overall.n}`
    : "None of these anime are scored";

  summaryEl.innerHTML = `
    <div>${filtered.length} anime match the selected statuses · ${tags.length} distinct tags at ≥ ${cutoff}%</div>
    <div>${overallText} (scores out of ${SCORE_MAX}, unscored entries ignored)</div>
    <div class="legend">
      <span><svg width="22" height="8"><line class="curve-tag" x1="1" x2="21" y1="4" y2="4"/></svg>Tag (fitted normal)</span>
      <span><svg width="22" height="8"><line class="curve-overall" x1="1" x2="21" y1="4" y2="4"/></svg>All anime</span>
      <span><svg width="22" height="8"><line class="rug" x1="11" x2="11" y1="1" y2="7"/></svg>Individual scores</span>
    </div>`;

  const max = Math.max(1, ...tags.map(t => t.anime.length));
  const frag = document.createDocumentFragment();

  tags.forEach((tag, i) => {
    const li = document.createElement("li");
    li.className = "tag-item";

    const row = document.createElement("div");
    row.className = "tag-row";
    row.innerHTML = `
      <span class="tag-rank">${i + 1}.</span>
      <span class="tag-name">${escapeHtml(tag.name)}<span class="tag-category">${escapeHtml(tag.category || "")}</span></span>
      <span class="tag-count">${tag.anime.length}</span>
      <div class="bar"><span style="width:${(tag.anime.length / max) * 100}%"></span></div>
      <span class="tag-stats">${statsText(tag.stats)}</span>
      ${distributionSvg(tag.stats, overall)}`;
    row.addEventListener("click", () => li.classList.toggle("expanded"));

    // Expanded section: a second copy of the small chart (shown by CSS only on
    // narrow windows, where the one in the row is hidden), then the anime list.
    const details = document.createElement("div");
    details.className = "tag-details";
    details.innerHTML = `
      <div class="tag-details-chart">
        ${distributionSvg(tag.stats, overall)}
        <span class="muted">Tap the chart to enlarge</span>
      </div>`;

    for (const mini of [row.querySelector(".dist"), details.querySelector(".dist")]) {
      mini.addEventListener("click", (e) => {
        e.stopPropagation();             // don't also expand/collapse the row
        openDistModal(tag, overall);
      });
      mini.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openDistModal(tag, overall);
        }
      });
    }

    const animeList = document.createElement("ul");
    animeList.className = "tag-anime";
    tag.anime
      .sort((a, b) => b.score - a.score || b.rank - a.rank || a.title.localeCompare(b.title))
      .forEach(a => {
        const item = document.createElement("li");
        const scoreHtml = a.score > 0
          ? `<span class="score" title="Your score (out of ${SCORE_MAX})">${a.score.toFixed(1)}</span>`
          : `<span class="score unscored" title="Not scored">–</span>`;
        item.innerHTML =
          scoreHtml +
          `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener">${escapeHtml(a.title)}</a>` +
          `<span class="rank" title="How strongly this tag applies to the anime">tag ${a.rank}%</span>`;
        animeList.appendChild(item);
      });

    details.appendChild(animeList);
    li.append(row, details);
    frag.appendChild(li);
  });

  tagListEl.innerHTML = "";
  tagListEl.appendChild(frag);
}

// ---------- Expanded distribution view ----------
const distModal = document.getElementById("distModal");
const distTitle = document.getElementById("distTitle");
const distSubtitle = document.getElementById("distSubtitle");
const distChart = document.getElementById("distChart");
const distTooltip = document.getElementById("distTooltip");
const distClose = document.getElementById("distClose");

const STATUS_LABELS = {
  COMPLETED: "Completed", CURRENT: "Watching", PAUSED: "Paused",
  DROPPED: "Dropped", REPEATING: "Rewatching", PLANNING: "Planning",
};
const FORMAT_LABELS = {
  TV: "TV", TV_SHORT: "TV Short", MOVIE: "Movie", SPECIAL: "Special",
  OVA: "OVA", ONA: "ONA", MUSIC: "Music",
};

// Layout of the big chart (SVG user units; the SVG scales to the box width).
const BIG = {
  W: 760,
  LEFT: 28, RIGHT: 28,
  TOP: 34,          // room for the µ label above the curves
  BASE: 250,        // curve baseline = x-axis
  LABEL_Y: 268,     // axis tick labels
  TITLE_Y: 288,     // axis title
  RUG_TOP: 306,     // first row of anime ticks
  LANE: 12,         // vertical step between stacked ticks with the same score
  TICK: 9,          // tick length
  HIT_W: 14,        // width of each tick's hover target
  SAMPLES: 200,
};

let modalState = null;   // { tag, overall, scored }
let activeHover = null;  // element currently highlighted

function bigDistributionSvg(tag, overall) {
  const s = tag.stats;
  const x = v => BIG.LEFT + (v / SCORE_MAX) * (BIG.W - BIG.LEFT - BIG.RIGHT);
  const curveH = BIG.BASE - BIG.TOP;

  const hasTagCurve = s.n >= 2 && s.sigma > 0;
  const hasOverall = overall.n >= 2 && overall.sigma > 0;
  const peaks = [];
  if (hasTagCurve) peaks.push(normalPdf(s.mu, s.mu, s.sigma));
  if (hasOverall) peaks.push(normalPdf(overall.mu, overall.mu, overall.sigma));
  const yMax = Math.max(...peaks, 1e-9);

  const path = (mu, sigma) => {
    let d = "";
    for (let i = 0; i <= BIG.SAMPLES; i++) {
      const v = (i / BIG.SAMPLES) * SCORE_MAX;
      const y = BIG.BASE - (normalPdf(v, mu, sigma) / yMax) * curveH;
      d += `${i ? "L" : "M"}${x(v).toFixed(1)},${y.toFixed(1)}`;
    }
    return d;
  };

  // Scored anime, stacked into lanes where several share the same score.
  const scored = tag.anime
    .filter(a => a.score > 0)
    .sort((a, b) => a.score - b.score || a.title.localeCompare(b.title));
  const laneCount = new Map();
  const placed = scored.map(a => {
    const key = a.score.toFixed(1);
    const lane = laneCount.get(key) || 0;
    laneCount.set(key, lane + 1);
    return { a, lane };
  });
  const lanes = Math.max(1, ...laneCount.values());
  const H = BIG.RUG_TOP + lanes * BIG.LANE + 6;

  let svg = "";

  // Vertical gridlines at every whole score, running through the tick area too.
  for (let v = 0; v <= SCORE_MAX; v++) {
    svg += `<line class="grid" x1="${x(v)}" x2="${x(v)}" y1="${BIG.TOP}" y2="${H - 4}"/>`;
    svg += `<line class="axis-tick" x1="${x(v)}" x2="${x(v)}" y1="${BIG.BASE}" y2="${BIG.BASE + 5}"/>`;
    svg += `<text class="axis-label" x="${x(v)}" y="${BIG.LABEL_Y}">${v}</text>`;
  }
  svg += `<line class="axis" x1="${x(0)}" x2="${x(SCORE_MAX)}" y1="${BIG.BASE}" y2="${BIG.BASE}"/>`;
  svg += `<text class="axis-title" x="${x(SCORE_MAX / 2)}" y="${BIG.TITLE_Y}">Score</text>`;

  // µ ± σ guides
  if (s.n > 0 && s.sigma > 0) {
    for (const v of [s.mu - s.sigma, s.mu + s.sigma]) {
      if (v < 0 || v > SCORE_MAX) continue;
      svg += `<line class="sigma-line" x1="${x(v)}" x2="${x(v)}" y1="${BIG.TOP}" y2="${BIG.BASE}"/>`;
    }
  }

  // Tag distribution
  if (hasTagCurve) {
    const d = path(s.mu, s.sigma);
    svg += `<g class="hover-curve" data-hover="tag">
      <path class="curve-fill" d="${d}L${x(SCORE_MAX)},${BIG.BASE}L${x(0)},${BIG.BASE}Z"/>
      <path class="curve-tag" d="${d}"/>
      <path class="hit" d="${d}"/>
    </g>`;
  }

  // Overall distribution, for comparison. Drawn after the tag's filled area
  // so it stays hoverable where the two overlap.
  if (hasOverall) {
    const d = path(overall.mu, overall.sigma);
    svg += `<g class="hover-curve" data-hover="overall">
      <path class="curve-overall" d="${d}"/>
      <path class="hit" d="${d}"/>
    </g>`;
  }

  // µ marker and label
  if (s.n > 0) {
    svg += `<line class="mu-line" x1="${x(s.mu)}" x2="${x(s.mu)}" y1="${BIG.TOP}" y2="${BIG.BASE}"/>`;
    svg += `<text class="mu-label" x="${x(s.mu)}" y="${BIG.TOP - 10}">µ ${s.mu.toFixed(2)}</text>`;
  }

  // One tick per scored anime, each with a hover target wider than the mark.
  placed.forEach(({ a, lane }, i) => {
    const cx = x(a.score);
    const y = BIG.RUG_TOP + lane * BIG.LANE;
    svg += `<g class="rug-g" data-hover="anime" data-i="${i}">
      <rect class="hit-rect" x="${cx - BIG.HIT_W / 2}" y="${y - 1.5}" width="${BIG.HIT_W}" height="${BIG.LANE}"/>
      <line class="rug" x1="${cx}" x2="${cx}" y1="${y}" y2="${y + BIG.TICK}"/>
    </g>`;
  });

  return {
    scored: placed.map(p => p.a),
    ticks: placed.map(p => ({ cx: x(p.a.score), lane: p.lane })),
    html: `<svg viewBox="0 0 ${BIG.W} ${H}" role="img" aria-label="Score distribution for ${escapeHtml(tag.name)}">${svg}</svg>`,
  };
}

function openDistModal(tag, overall) {
  const { html, scored, ticks } = bigDistributionSvg(tag, overall);
  modalState = { tag, overall, scored, ticks };

  distTitle.textContent = tag.name;
  const s = tag.stats;
  distSubtitle.innerHTML =
    (tag.category ? `${escapeHtml(tag.category)} · ` : "") +
    (s.n
      ? `µ <b>${s.mu.toFixed(2)}</b> · σ <b>${s.sigma.toFixed(2)}</b> · ${s.n} of ${tag.anime.length} anime scored`
      : `none of its ${tag.anime.length} anime are scored`) +
    (overall.n ? ` <span class="muted">· all anime: µ ${overall.mu.toFixed(2)} · σ ${overall.sigma.toFixed(2)}</span>` : "");

  distChart.innerHTML = html;
  distModal.hidden = false;
  document.body.classList.add("modal-open");
  distClose.focus();
}

function closeDistModal() {
  distModal.hidden = true;
  document.body.classList.remove("modal-open");
  hideTooltip();
  modalState = null;
}

function tooltipContent(el) {
  const { tag, overall, scored } = modalState;
  const kind = el.dataset.hover;

  if (kind === "tag" || kind === "overall") {
    const st = kind === "tag" ? tag.stats : overall;
    const name = kind === "tag" ? escapeHtml(tag.name) : "All anime";
    const lo = Math.max(0, st.mu - st.sigma), hi = Math.min(SCORE_MAX, st.mu + st.sigma);
    return `<div class="tt-title">${name}</div>
      <div class="tt-sub">Fitted normal distribution</div>
      <table>
        <tr><td>µ</td><td>${st.mu.toFixed(2)}</td></tr>
        <tr><td>σ</td><td>${st.sigma.toFixed(2)}</td></tr>
        <tr><td>n</td><td>${st.n} scored</td></tr>
        <tr><td>µ ± σ</td><td>${lo.toFixed(2)} – ${hi.toFixed(2)}</td></tr>
      </table>`;
  }

  const a = scored[Number(el.dataset.i)];
  const details = [
    FORMAT_LABELS[a.format] || a.format,
    a.year,
    a.episodes ? `${a.episodes} ep` : null,
  ].filter(Boolean).join(" · ");
  return `<div class="tt-anime">
      ${a.cover ? `<img src="${escapeHtml(a.cover)}" alt="">` : ""}
      <div>
        <div class="tt-title">${escapeHtml(a.title)}</div>
        ${details ? `<div class="tt-sub">${escapeHtml(details)}</div>` : ""}
        <table>
          <tr><td>Your score</td><td><b>${a.score.toFixed(1)}</b></td></tr>
          <tr><td>Tag</td><td>${a.rank}%</td></tr>
          <tr><td>Status</td><td>${STATUS_LABELS[a.status] || a.status}</td></tr>
        </table>
      </div>
    </div>`;
}

function showTooltip(html, clientX, clientY) {
  distTooltip.innerHTML = html;
  distTooltip.hidden = false;
  // Place below-right of the pointer, flipping if it would leave the window.
  const pad = 14;
  const { width, height } = distTooltip.getBoundingClientRect();
  let left = clientX + pad, top = clientY + pad;
  if (left + width > window.innerWidth - 8) left = clientX - width - pad;
  if (top + height > window.innerHeight - 8) top = clientY - height - pad;
  distTooltip.style.left = `${Math.max(8, left)}px`;
  distTooltip.style.top = `${Math.max(8, top)}px`;
}

function hideTooltip() {
  distTooltip.hidden = true;
  activeHover?.classList.remove("active");
  activeHover = null;
}

// Hover targets of neighbouring ticks overlap, so the one under the pointer
// isn't always the closest. Pick the closest tick in the same lane instead.
function nearestTick(e, el) {
  const svg = distChart.querySelector("svg");
  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const px = pt.matrixTransform(svg.getScreenCTM().inverse()).x;

  const lane = modalState.ticks[Number(el.dataset.i)].lane;
  let best = -1, bestDist = Infinity;
  modalState.ticks.forEach((t, i) => {
    const dist = Math.abs(t.cx - px);
    if (t.lane === lane && dist < bestDist) { best = i; bestDist = dist; }
  });
  return distChart.querySelector(`.rug-g[data-i="${best}"]`) || el;
}

function handleChartPointer(e) {
  let el = e.target.closest("[data-hover]");
  if (el?.dataset.hover === "anime") el = nearestTick(e, el);
  if (!el) return hideTooltip();
  if (el !== activeHover) {
    activeHover?.classList.remove("active");
    activeHover = el;
    el.classList.add("active");
  }
  showTooltip(tooltipContent(el), e.clientX, e.clientY);
}

distChart.addEventListener("pointermove", handleChartPointer);
distChart.addEventListener("pointerdown", handleChartPointer);   // tap on touch screens
distChart.addEventListener("pointerleave", hideTooltip);
distClose.addEventListener("click", closeDistModal);
distModal.querySelector("[data-close]").addEventListener("click", closeDistModal);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !distModal.hidden) closeDistModal();
});

// ---------- UI wiring ----------
function setStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle("error", isError);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function updateStatusSummary() {
  statusSummary.textContent = `(${statusBoxes.filter(b => b.checked).length}/${statusBoxes.length})`;
}

dropdownToggle.addEventListener("click", () => {
  const open = dropdown.classList.toggle("open");
  dropdownToggle.setAttribute("aria-expanded", open);
});

document.addEventListener("click", (e) => {
  if (!dropdown.contains(e.target)) {
    dropdown.classList.remove("open");
    dropdownToggle.setAttribute("aria-expanded", "false");
  }
});

statusBoxes.forEach(box => box.addEventListener("change", () => {
  updateStatusSummary();
  render();
}));

function updateSortDirButton() {
  sortDirButton.textContent = sortDesc ? "↓ Desc" : "↑ Asc";
}

sortBySelect.addEventListener("change", () => {
  sortDesc = DEFAULT_DESC[sortBySelect.value];
  updateSortDirButton();
  render();
});

sortDirButton.addEventListener("click", () => {
  sortDesc = !sortDesc;
  updateSortDirButton();
  render();
});

updateSortDirButton();

cutoffInput.addEventListener("input", () => {
  cutoffValue.textContent = `${cutoffInput.value}%`;
  render();
});