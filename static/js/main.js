const API_URL = "https://graphql.anilist.co";

const QUERY = `
query ($userName: String) {
  MediaListCollection(userName: $userName, type: ANIME) {
    lists {
      entries {
        status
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

// All entries for the current user: [{ status, media }]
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
  summaryEl.textContent = "";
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

// ---------- Tallying ----------
function getSelectedStatuses() {
  return new Set(statusBoxes.filter(b => b.checked).map(b => b.value));
}

function tallyTags(filteredEntries, cutoff) {
  const tags = new Map(); // name -> { name, category, anime: [{title, url, rank}] }

  for (const { media } of filteredEntries) {
    const title = media.title.english || media.title.romaji;
    for (const tag of media.tags) {
      if (tag.rank < cutoff) continue;
      if (!tags.has(tag.name)) {
        tags.set(tag.name, { name: tag.name, category: tag.category, anime: [] });
      }
      tags.get(tag.name).anime.push({ title, url: media.siteUrl, rank: tag.rank });
    }
  }

  return [...tags.values()].sort(
    (a, b) => b.anime.length - a.anime.length || a.name.localeCompare(b.name)
  );
}

// ---------- Rendering ----------
function render() {
  if (!entries.length) return;

  const statuses = getSelectedStatuses();
  const cutoff = Number(cutoffInput.value);
  const filtered = entries.filter(e => statuses.has(e.status));
  const tags = tallyTags(filtered, cutoff);

  summaryEl.textContent =
    `${filtered.length} anime match the selected statuses · ` +
    `${tags.length} distinct tags at ≥ ${cutoff}%`;

  const max = tags.length ? tags[0].anime.length : 1;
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
      <div class="bar"><span style="width:${(tag.anime.length / max) * 100}%"></span></div>`;
    row.addEventListener("click", () => li.classList.toggle("expanded"));

    const animeList = document.createElement("ul");
    animeList.className = "tag-anime";
    tag.anime
      .sort((a, b) => b.rank - a.rank || a.title.localeCompare(b.title))
      .forEach(a => {
        const item = document.createElement("li");
        item.innerHTML = `<a href="${a.url}" target="_blank" rel="noopener">${escapeHtml(a.title)}</a> <span class="rank">${a.rank}%</span>`;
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
  return str.replace(/[&<>"']/g, c => ({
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

cutoffInput.addEventListener("input", () => {
  cutoffValue.textContent = `${cutoffInput.value}%`;
  render();
});