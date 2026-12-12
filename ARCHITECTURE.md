# Architecture

AniLysis is a static page (`index.html`, `static/css/styles.css`, `static/js/main.js`) that loads a user's anime list from the AniList GraphQL API and shows which tags appear in it, how often they appear, and how the user scores anime with each tag. Any tag's score distribution can be opened in a larger, interactive view.

The tag list is rebuilt from scratch every time the input changes. Fetched data is cached, then on each change it's filtered, tallied, fitted to normal distributions, sorted and rendered into a single DOM fragment that replaces the old list.

```
fetch (once per username)
   └─► entries ──► filter by status ──► tally tags ──► fit µ/σ per tag ──► sort ──► build DOM ──► swap in
                    ▲                    ▲                                    ▲
             status checkboxes      cutoff slider                   order-by select / direction
```

## 1. The source data (`entries`)

The query asks for each list entry's status, the user's score, the anime's tags, and a few details shown in the expanded view's tooltips:

```graphql
entries {
  status
  score(format: POINT_10_DECIMAL)
  media {
    id siteUrl title { romaji english }
    format seasonYear episodes coverImage { medium }
    tags { name rank category isMediaSpoiler }
  }
}
```

- **Score format:** `POINT_10_DECIMAL` returns every user's scores on a 0–10 scale (e.g. `8.5`), whatever scoring system they use on AniList. A score of `0` means the entry is unscored.
- **Deduplication:** AniList groups entries into lists, and the same anime can sit in both a status list and a custom list. `fetchUserAnime()` flattens the lists into a `Map` keyed by `media.id` and keeps only the first entry for each anime.

The result goes into the module-level `entries` array of `{ status, score, media }` objects and isn't fetched again until a new username is submitted.

## 2. Filtering by status

`render()` begins with:

```js
const statuses = getSelectedStatuses();          // Set of e.g. "COMPLETED", "CURRENT"
const filtered = entries.filter(e => statuses.has(e.status));
```

The checkbox values match AniList's `MediaListStatus` enum, so the filter is a direct `Set.has()` lookup with no translation. For example, "Watching" is `CURRENT` and "Rewatching" is `REPEATING`.

## 3. Building the tally (`tallyTags`)

This step turns a list of anime, each carrying tags, into a list of tags, each carrying anime:

```js
const tags = new Map(); // tag name -> { name, category, anime: [...] }

for (const { media, score, status } of filteredEntries) {
  const title = media.title.english || media.title.romaji;
  const info = { title, score, status, url: media.siteUrl, format: media.format,
                 year: media.seasonYear, episodes: media.episodes, cover: media.coverImage?.medium };
  for (const tag of media.tags) {
    if (tag.rank < cutoff) continue;               // the acceptance cutoff
    if (!tags.has(tag.name)) tags.set(tag.name, { name: tag.name, category: tag.category, anime: [] });
    tags.get(tag.name).anime.push({ ...info, rank: tag.rank });
  }
}
```

- **Why a `Map`:** finding a tag by name is O(1), so the whole pass is O(total tags across all anime), which is fast even for lists with thousands of entries.
- **Rank:** AniList's `rank` is a 0–100 percentage of how strongly a tag applies to that anime. A tag counts when its rank is at least the cutoff, which starts at 90%.
- **Each anime record:** the `info` object is built once per anime and spread into a new record for each of its tags, with that tag's `rank` added. Each record carries everything the expanded list and the tooltips need, so no lookups back into `entries` are required.
- **The count:** a tag's count is just `anime.length`. There's no separate counter.

After the loop, each tag gets a `stats` object from `fitNormal()` (next section). `tallyTags` returns the tags unsorted; ordering is a separate step.

## 4. Score statistics (`fitNormal`)

```js
function fitNormal(scores) {
  const xs = scores.filter(s => s > 0);            // unscored entries are ignored
  const n = xs.length;
  if (n === 0) return { n, mu: null, sigma: null, scores: xs };

  const mu = xs.reduce((sum, x) => sum + x, 0) / n;
  const variance = xs.reduce((sum, x) => sum + (x - mu) ** 2, 0) / n;
  return { n, mu, sigma: Math.sqrt(variance), scores: xs };
}
```

- **Two values describe the curve:** a normal distribution is fully defined by its mean µ and standard deviation σ, so fitting one is just computing those two numbers.
- **Population σ:** the formula divides by `n`, not `n − 1`. The scores are treated as the complete set being described, not a sample from a larger one.
- **Edge cases:** `n = 0` gives no µ or σ. `n = 1`, or all scores being equal, gives σ = 0, where no bell curve can be drawn.
- **Kept scores:** the filtered `scores` array is returned too, so the chart can draw a tick for each real score.

`render()` also calls `fitNormal()` on all filtered entries to get the user's overall distribution, which is shown in the summary and drawn behind every tag's curve for comparison.

## 5. Sorting (`sortTags`)

The order-by select chooses the key: `count` (anime, the default), `name`, `mu`, `sigma` or `n`. A button toggles the direction.

```js
return tags.sort((a, b) => {
  if (needsStats) {                                // key is "mu" or "sigma"
    const aMissing = a.stats.n === 0, bMissing = b.stats.n === 0;
    if (aMissing !== bMissing) return aMissing ? 1 : -1;
    if (aMissing) return byCount(a, b) || byName(a, b);
  }
  return dir * primary(a, b) || byCount(a, b) || byName(a, b);
});
```

- **Direction:** `dir` is `-1` for descending and `1` for ascending, and it multiplies only the primary comparison. Changing the key resets the direction from `DEFAULT_DESC`: names A→Z, numbers highest first.
- **Tags with no scores:** their µ and σ are `null`, so for those two keys they always go last, whatever the direction.
- **Ties:** the `||` chain works because a comparison result of `0` is falsy. Equal values fall through to anime count, then to name.

## 6. Rendering the DOM

```html
<ol id="tagList">
  <li class="tag-item">                 <!-- one per tag -->
    <div class="tag-row">               <!-- clickable summary line -->
      <span class="tag-rank">1.</span>
      <span class="tag-name">Fantasy<span class="tag-category">Theme</span></span>
      <span class="tag-count">22</span>
      <div class="bar"><span style="width:100%"></span></div>
      <span class="tag-stats">µ <b>7.25</b> · σ <b>1.45</b> · n 21</span>
      <svg class="dist">…</svg>          <!-- distribution chart, see section 7 -->
    </div>
    <div class="tag-details">           <!-- hidden until expanded -->
      <div class="tag-details-chart">   <!-- narrow windows only, see section 9 -->
        <svg class="dist">…</svg>        <!-- second copy of the same chart -->
        <span class="muted">Tap the chart to enlarge</span>
      </div>
      <ul class="tag-anime">
        <li><span class="score">9.5</span><a href="…">Title</a><span class="rank">tag 91%</span></li>
        …
      </ul>
    </div>
  </li>
  …
</ol>
```

Some details:

- **Off-document building:** every `<li>` is appended to a `DocumentFragment`, which isn't part of the live page. The list is then swapped in with one `innerHTML = ""` and one `appendChild(frag)`. The browser lays out the page once, not once per tag.
- **Mixed construction:** the outer elements are made with `createElement`, so the click listener can be attached directly to `row`. The content inside them is filled with template strings because that's shorter. Everything that comes from the API, URLs included, goes through `escapeHtml()` first, so a tag or title containing `<` can't inject HTML.
- **Bar widths:** `max` is the largest anime count of any tag, and each bar is `count / max * 100%` wide. The widest bar is always full, whatever the sort order, and the others show their size relative to it, not to the total number of anime.
- **Rank numbers:** each row's number is its position in the current order.
- **Anime order inside a tag:** sorted by the user's score, highest first, then by tag rank, then by title. Unscored anime (score `0`) end up last and show a grey `–`. This sorts the array in place, which is fine because `tallyTags` builds fresh arrays on every render.

## 7. The distribution chart (`distributionSvg`)

Each row has an inline SVG, 180 × 44 px, with a horizontal axis from 0 to 10. A second copy of the same SVG sits in the row's expanded section, for narrow windows (section 9).

| Layer | Drawn when | Element |
|---|---|---|
| Overall curve (dashed grey) | overall n ≥ 2 and σ > 0 | `path.curve-overall` |
| Tag curve with light fill (blue) | tag n ≥ 2 and σ > 0 | `path.curve-fill`, `path.curve-tag` |
| µ marker | tag n ≥ 1 | `line.mu-line` |
| One tick per real score | tag n ≥ 1 | `line.rug` below the axis |

- **Curve geometry:** `curvePath()` samples the normal density function at 81 evenly spaced points from 0 to 10 and joins them into one `M…L…L…` path. The fill reuses the same path, closed along the axis.
- **Shared y-scale:** within each chart, both curves are scaled to the taller of the two peaks (the density at µ, `1 / (σ√2π)`). This keeps the tag and overall curves comparable. A narrow, tall tag curve means the user scores that tag consistently.
- **σ = 0:** no curve can be drawn, so only the µ line and the score ticks appear.
- **Hover text:** the SVG's `<title>` holds µ, σ and n for the tag and for all anime, plus "Click to enlarge", which the browser shows as a native tooltip. The same text, without the hint, is set as `aria-label` for screen readers.
- **Opening the expanded view:** the SVG has `tabindex="0"` so it can be focused with Tab. A click, or Enter or Space while it's focused, calls `openDistModal(tag, overall)`. Both copies of the chart get the same listeners in one loop. The click handler calls `stopPropagation()`, so clicking the chart doesn't also expand or collapse the row.

## 8. The expanded distribution view

### Structure

The modal's markup lives in `index.html` and is reused for every tag:

```html
<div id="distModal" class="modal" hidden>
  <div class="modal-backdrop" data-close></div>     <!-- dark overlay, click closes -->
  <div class="modal-box" role="dialog" aria-modal="true">
    header (#distTitle, #distSubtitle, × button) · legend · #distChart · hint
  </div>
  <div id="distTooltip" class="chart-tooltip" hidden></div>
</div>
```

- **Opening:** `openDistModal()` fills the title and subtitle, writes the chart SVG into `#distChart`, removes `hidden`, adds `modal-open` to `<body>` (which stops the page behind from scrolling) and moves focus to the × button.
- **Closing:** `closeDistModal()` reverses this. It runs from the × button, a click on the backdrop, or Esc.
- **Layering:** `.modal` is `position: fixed` covering the viewport. `.modal-box` has a solid background, so the list behind it doesn't show through. It's at most 900 px wide and scrolls if a tag has many stacked ticks.
- **State:** `modalState` holds the current `tag`, `overall` stats, the scored anime in tick order, and each tick's position. Tooltips read from it, so nothing has to be looked up from the DOM.

### The large chart (`bigDistributionSvg`)

The chart is drawn in a 760-unit-wide coordinate system and scales to the box width (`width: 100%; height: auto`). All positions are set in the `BIG` constant object.

| Area | Contents |
|---|---|
| Top margin | µ label above the µ line |
| Curve area, down to `BASE` | gridlines, µ ± σ lines, tag curve with fill, dashed overall curve, µ line |
| Below `BASE` | axis line, a tick mark and label at each whole score 0–10, axis title "Score" |
| From `RUG_TOP` | one tick per scored anime, stacked downward |

- **Curves:** same method as the small chart, sampled at 201 points instead of 81, with both curves on one shared y-scale. There's no y-axis, because probability density values aren't meaningful to read off.
- **Drawing order:** the overall curve is drawn after the tag's filled area, so it can be hovered where the two overlap.
- **Gridlines:** run from the top of the curve area to the bottom of the tick area, so a tick can be lined up with the axis labels.
- **µ ± σ lines:** dotted lines at one standard deviation either side of µ. About two thirds of a normal distribution lies between them. A line is left out if it would fall outside 0–10.
- **Tick lanes:** scored anime are sorted by score, and each gets a `lane` number counting how many anime before it share its exact score. The lane sets how far down the tick is drawn, so anime with the same score sit in a column with one tick each. The SVG grows taller to fit the deepest column.

### Hovering

Every hoverable element has a `data-hover` attribute: `"tag"` or `"overall"` on a curve's `<g>`, and `"anime"` (with `data-i`, the anime's index) on a tick's `<g>`. One set of pointer listeners on `#distChart` handles all of them:

```js
function handleChartPointer(e) {
  let el = e.target.closest("[data-hover]");
  if (el?.dataset.hover === "anime") el = nearestTick(e, el);
  if (!el) return hideTooltip();
  // move the .active class to el, then show the tooltip for it at the pointer
}
```

- **Events:** `pointermove` updates the tooltip as the pointer moves. `pointerdown` makes a tap work on touch screens, and `pointerleave` hides it.
- **Curve hover areas:** each curve has a second, invisible copy of its path with a 14-unit-wide transparent stroke and `pointer-events: stroke`. That makes a 2-unit line easy to hover. The tag's filled area is hoverable as well.
- **Tick hover areas:** each tick has an invisible `<rect>` 14 units wide (`BIG.HIT_W`) covering its lane's full height, about 3.5 times the width of the 4-unit tick.
- **Overlapping tick areas:** neighbouring scores are about 7 units apart, so the 14-unit areas overlap, and whichever `<rect>` is on top isn't always the closest tick. `nearestTick()` converts the pointer position into chart units with `getScreenCTM().inverse()` and picks the tick in the same lane that's nearest to it.
- **Highlighting:** the hovered element gets the `active` class. CSS then thickens the curve, or turns the tick white and widens it from 4 to 5 units.

### Tooltip content (`tooltipContent`)

| Hovered | Shows |
|---|---|
| Tag curve | tag name, µ, σ, n scored, µ ± σ range |
| Overall curve | the same for all anime |
| Tick | cover image, title, format · year · episodes, your score, tag %, status |

AniList's enum values are turned into readable text with `STATUS_LABELS` (e.g. `CURRENT` → "Watching") and `FORMAT_LABELS` (e.g. `TV_SHORT` → "TV Short").

The tooltip is a `position: fixed` element with `pointer-events: none`, so it never blocks the elements under it. `showTooltip()` places it below and to the right of the pointer. If it would leave the window, it flips to the other side.

## 9. Expand and collapse

Each row's click handler runs `li.classList.toggle("expanded")`. The CSS does the rest:

```css
.tag-details { display: none; }
.tag-item.expanded .tag-details { display: block; }
```

There's no JavaScript state for which tags are open, only the class on the element. That's why expanded rows close whenever the list re-renders: the elements are rebuilt and lose the class.

Layout is also handled in CSS:
- **Tag rows:** `.tag-row` is a six-column grid (number, name, count, bar, stats, chart), so the columns line up across rows without a `<table>`. Below 900 px the bar is hidden. µ and σ always stay visible.
- **Chart placement by window width:** the row's chart and the copy in `.tag-details-chart` are swapped by one media query, with no JavaScript resize handling:

  | Window width | Row chart | Chart in expanded section |
  |---|---|---|
  | above 640 px | shown in the row | hidden |
  | 640 px or less | hidden | shown above the anime list, up to 360 px wide |

  The expanded copy has a `viewBox`, so CSS (`width: 100%; height: auto`) scales it up without redrawing. Rendering both copies costs one extra small SVG per tag and means a window resize just works.
- **Expanded list:** it flows into two CSS columns, with `break-inside: avoid` so an entry is never split. Each `<li>` is its own three-column grid (score, title, tag %), so scores line up in a column.

## 10. When it re-renders

| Trigger | What runs |
|---|---|
| Form submit | Fetch → `entries` replaced → `render()` |
| Status checkbox `change` | Update the "(n/6)" label → `render()` |
| Cutoff slider `input` | Update the "%" label → `render()` |
| Order-by select `change` | Reset direction to that key's default → `render()` |
| Direction button `click` | Flip direction → `render()` |
| Small chart click / Enter | `openDistModal()` (no list re-render) |

The slider uses the `input` event, not `change`, so the list updates live while dragging. Each render redoes the full filter → tally → fit → sort → DOM rebuild. With a few hundred anime that's well under a frame. For very large lists, the DOM rebuild could be moved inside `requestAnimationFrame`, so it happens at most once per frame.

The order-by controls are hidden until the first successful render.

The expanded view is a snapshot: it's built from the tag's data at the moment it opens and isn't updated while open. The modal covers the controls, so the filters can't change underneath it anyway.

## Known trade-offs

- **Lost expanded state:** expanded rows close on every re-render. To keep them open, store the open tag names in a `Set` and re-apply the `expanded` class during `render()`.
- **Small samples dominate µ and σ sorting:** a tag with one or two scored anime can land at the top or bottom by chance. A minimum-n filter would fix this.
- **Normal fit at the top of the scale:** scores tend to cluster near the top of the scale and can't go above 10, so a normal curve is only a rough fit. The score ticks show where it's off.
- **Expanded view is cramped on phones:** the large chart scales down to the window width, so its labels get small and neighbouring ticks are hard to tap.
- **Many anime with one score make a tall chart:** a tag with dozens of anime at the same score gets a column of dozens of stacked ticks. The modal scrolls, but the curves may scroll out of view while looking at the ticks.
- **Hidden lists still built:** the anime list for every tag is created even while hidden. For a very large library, each `<ul>` could be created only when its row is first clicked.
- **Spoiler tags are counted:** tags with `isMediaSpoiler` are treated like any other tag. Filtering them out is a one-line check in `tallyTags()`.