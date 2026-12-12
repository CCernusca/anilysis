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

  for (const { media, score } of filteredEntries) {
    const title = media.title.english || media.title.romaji;
    for (const tag of media.tags) {
      if (tag.rank < cutoff) continue;
      if (!tags.has(tag.name)) {
        tags.set(tag.name, { name: tag.name, category: tag.category, anime: [] });
      }
      tags.get(tag.name).anime.push({ title, url: media.siteUrl, rank: tag.rank, score });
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

  return `<svg class="dist" viewBox="0 0 ${CHART_W} ${CHART_H}" width="${CHART_W}" height="${CHART_H}" role="img" aria-label="${escapeHtml(tip)}">
    <title>${escapeHtml(tip)}</title>${body}</svg>`;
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

    li.append(row, animeList);
    frag.appendChild(li);
  });

  tagListEl.innerHTML = "";
  tagListEl.appendChild(frag);
}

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