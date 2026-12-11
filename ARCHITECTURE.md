
# Architecture

## Overview

AniLysis is a static, client-only web app. There is no backend, build step, or bundler — plain HTML/CSS/JS served as-is. All anime data is fetched directly from the public AniList GraphQL API from the browser at request time; nothing is cached or stored server-side.

## Data flow

The tag list is rebuilt from scratch every time the input changes. Fetched data is cached, then on each change it's filtered, tallied, sorted and rendered into a single DOM fragment that replaces the old list.
 
### 1. The source data (`entries`)
 
`fetchUserAnime()` returns a flat array of `{ status, media }` objects. AniList groups entries into lists, and the same anime can sit in both a status list and a custom list, so the function flattens the lists into a `Map` keyed by `media.id`. Only the first entry for each anime is kept. The result goes into the module-level `entries` variable and isn't fetched again until a new username is submitted.
 
### 2. Filtering by status
 
`render()` begins with:
 
```js
const statuses = getSelectedStatuses();          // Set of e.g. "COMPLETED", "CURRENT"
const filtered = entries.filter(e => statuses.has(e.status));
```
 
The checkbox values match AniList's `MediaListStatus` enum, so the filter is a direct `Set.has()` lookup with no translation. For example, "Watching" is `CURRENT` and "Rewatching" is `REPEATING`.
 
### 3. Building the tally (`tallyTags`)
 
This step turns a list of anime, each carrying tags, into a list of tags, each carrying anime:
 
```js
const tags = new Map(); // tag name -> { name, category, anime: [...] }
 
for (const { media } of filteredEntries) {
  const title = media.title.english || media.title.romaji;
  for (const tag of media.tags) {
    if (tag.rank < cutoff) continue;               // the acceptance cutoff
    if (!tags.has(tag.name)) tags.set(tag.name, { name: tag.name, category: tag.category, anime: [] });
    tags.get(tag.name).anime.push({ title, url: media.siteUrl, rank: tag.rank });
  }
}
```
 
- **Why a `Map`:** finding a tag by name is O(1), so the whole pass is O(total tags across all anime), which is fast even for lists with thousands of entries.
- **Rank:** AniList's `rank` is a 0–100 percentage of how strongly a tag applies to that anime. A tag counts when its rank is at least the cutoff.
- **Each anime record:** stores the anime's own `rank` for that tag, so the expanded view can show how strongly each anime matches.
- **The count:** a tag's count is just `anime.length`. There's no separate counter.
 
The map is then turned into an array and sorted by count, highest first, with ties broken alphabetically by name:
 
```js
.sort((a, b) => b.anime.length - a.anime.length || a.name.localeCompare(b.name))
```
 
The `||` works because a numeric difference of `0` is falsy, so the comparison falls through to the name.
 
### 4. Rendering the DOM
 
```html
<ol id="tagList">
  <li class="tag-item">                 <!-- one per tag -->
    <div class="tag-row">               <!-- clickable summary line -->
      <span class="tag-rank">1.</span>
      <span class="tag-name">Male Protagonist<span class="tag-category">Cast-Main Cast</span></span>
      <span class="tag-count">42</span>
      <div class="bar"><span style="width:100%"></span></div>
    </div>
    <ul class="tag-anime">              <!-- hidden until expanded -->
      <li><a href="…">Title</a> <span class="rank">94%</span></li>
      …
    </ul>
  </li>
  …
</ol>
```
 
Some details:
 
- **Off-document building:** every `<li>` is appended to a `DocumentFragment`, which isn't part of the live page. The list is then swapped in with one `innerHTML = ""` and one `appendChild(frag)`. The browser lays out the page once, not once per tag.
- **Mixed construction:** the outer elements are made with `createElement`, so the click listener can be attached directly to `row`. The content inside them is filled with template strings because that's shorter. Anything that comes from the API goes through `escapeHtml()` first, so a tag or title containing `<` can't inject HTML.
- **Bar widths:** `max` is the top tag's count, and each bar is `count / max * 100%` wide. The first bar is always full, and the others show their size relative to it, not to the total number of anime.
- **Anime order inside a tag:** sorted by tag rank, highest first, then by title. This sorts the array in place, which is fine because `tallyTags` builds fresh arrays on every render.
 
### 5. Expand and collapse
 
Each row's click handler runs `li.classList.toggle("expanded")`. The CSS does the rest:
 
```css
.tag-anime { display: none; }
.tag-item.expanded .tag-anime { display: block; }
```
 
There's no JavaScript state for which tags are open, only the class on the element. That's why expanded rows close when the slider moves or a status changes: the elements are rebuilt and lose the class.
 
Layout is also handled in CSS. `.tag-row` is a four-column grid (number, name, count, bar), so the columns line up across rows without a `<table>`. The expanded anime list uses CSS `columns: 2`, with `break-inside: avoid` so an entry is never split across the two columns.
 
### 6. When it re-renders
 
| Trigger | What runs |
|---|---|
| Form submit | Fetch → `entries` replaced → `render()` |
| Status checkbox `change` | Update the "(n/6)" label → `render()` |
| Slider `input` | Update the "%" label → `render()` |
 
The slider uses the `input` event, not `change`, so the list updates live while dragging. Each render redoes the full filter → tally → sort → DOM rebuild. With a few hundred anime that's well under a frame. For very large lists, the tally could be recomputed on every `input` but the DOM rebuilt inside `requestAnimationFrame`, so it happens at most once per frame.
 
### Known trade-offs
 
- **Lost expanded state:** expanded rows close on every re-render. To keep them open, store the open tag names in a `Set` and re-apply the `expanded` class during `render()`.
- **Unescaped URL:** `a.url` is placed in the `href` without escaping. AniList's `siteUrl` values are safe, but running them through `escapeHtml()` too would cost nothing.
- **Hidden lists still built:** the anime list for every tag is created even while hidden. For a very large library, each `<ul>` could be created only when its row is first clicked.
