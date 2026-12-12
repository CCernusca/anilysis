# Architecture

AniLysis is a static page (`index.html`, `static/css/styles.css`, `static/js/main.js`) that loads a user's anime list from the AniList GraphQL API and shows which tags appear in it, how often they appear, and how the user scores anime with each tag.

The tag list is rebuilt from scratch every time the input changes. Fetched data is cached, then on each change it's filtered, tallied, fitted to normal distributions, sorted and rendered into a single DOM fragment that replaces the old list.

```
fetch (once per username)
   └─► entries ──► filter by status ──► tally tags ──► fit µ/σ per tag ──► sort ──► build DOM ──► swap in
                    ▲                    ▲                                    ▲
             status checkboxes      cutoff slider                   order-by select / direction
```

## 1. The source data (`entries`)

The query asks for each list entry's status, the user's score and the anime's tags:

```graphql
entries {
  status
  score(format: POINT_10_DECIMAL)
  media { id siteUrl title { romaji english } tags { name rank category isMediaSpoiler } }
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

for (const { media, score } of filteredEntries) {
  const title = media.title.english || media.title.romaji;
  for (const tag of media.tags) {
    if (tag.rank < cutoff) continue;               // the acceptance cutoff
    if (!tags.has(tag.name)) tags.set(tag.name, { name: tag.name, category: tag.category, anime: [] });
    tags.get(tag.name).anime.push({ title, url: media.siteUrl, rank: tag.rank, score });
  }
}
```

- **Why a `Map`:** finding a tag by name is O(1), so the whole pass is O(total tags across all anime), which is fast even for lists with thousands of entries.
- **Rank:** AniList's `rank` is a 0–100 percentage of how strongly a tag applies to that anime. A tag counts when its rank is at least the cutoff.
- **Each anime record:** stores the tag's `rank` for that anime and the user's `score`, so the expanded view can show both.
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
    <ul class="tag-anime">              <!-- hidden until expanded -->
      <li><span class="score">9.5</span><a href="…">Title</a><span class="rank">tag 91%</span></li>
      …
    </ul>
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

Each row has an inline SVG, 180 × 44 px, with a horizontal axis from 0 to 10.

| Layer | Drawn when | Element |
|---|---|---|
| Overall curve (dashed grey) | overall n ≥ 2 and σ > 0 | `path.curve-overall` |
| Tag curve with light fill (blue) | tag n ≥ 2 and σ > 0 | `path.curve-fill`, `path.curve-tag` |
| µ marker | tag n ≥ 1 | `line.mu-line` |
| One tick per real score | tag n ≥ 1 | `line.rug` below the axis |

- **Curve geometry:** `curvePath()` samples the normal density function at 81 evenly spaced points from 0 to 10 and joins them into one `M…L…L…` path. The fill reuses the same path, closed along the axis.
- **Shared y-scale:** within each chart, both curves are scaled to the taller of the two peaks (the density at µ, `1 / (σ√2π)`). This keeps the tag and overall curves comparable. A narrow, tall tag curve means the user scores that tag consistently.
- **σ = 0:** no curve can be drawn, so only the µ line and the score ticks appear.
- **Hover text:** the SVG's `<title>` holds µ, σ and n for the tag and for all anime, which the browser shows as a native tooltip. The same text is set as `aria-label` for screen readers.

## 8. Expand and collapse

Each row's click handler runs `li.classList.toggle("expanded")`. The CSS does the rest:

```css
.tag-anime { display: none; }
.tag-item.expanded .tag-anime { display: block; }
```

There's no JavaScript state for which tags are open, only the class on the element. That's why expanded rows close whenever the list re-renders: the elements are rebuilt and lose the class.

Layout is also handled in CSS:
- **Tag rows:** `.tag-row` is a six-column grid (number, name, count, bar, stats, chart), so the columns line up across rows without a `<table>`. Below 900 px the bar is hidden, and below 640 px the chart is too, but µ and σ always stay visible.
- **Expanded list:** it flows into two CSS columns, with `break-inside: avoid` so an entry is never split. Each `<li>` is its own three-column grid (score, title, tag %), so scores line up in a column.

## 9. When it re-renders

| Trigger | What runs |
|---|---|
| Form submit | Fetch → `entries` replaced → `render()` |
| Status checkbox `change` | Update the "(n/6)" label → `render()` |
| Cutoff slider `input` | Update the "%" label → `render()` |
| Order-by select `change` | Reset direction to that key's default → `render()` |
| Direction button `click` | Flip direction → `render()` |

The slider uses the `input` event, not `change`, so the list updates live while dragging. Each render redoes the full filter → tally → fit → sort → DOM rebuild. With a few hundred anime that's well under a frame. For very large lists, the DOM rebuild could be moved inside `requestAnimationFrame`, so it happens at most once per frame.

The order-by controls are hidden until the first successful render.

## Known trade-offs

- **Lost expanded state:** expanded rows close on every re-render. To keep them open, store the open tag names in a `Set` and re-apply the `expanded` class during `render()`.
- **Small samples dominate µ and σ sorting:** a tag with one or two scored anime can land at the top or bottom by chance. A minimum-n filter would fix this.
- **Normal fit at the top of the scale:** scores tend to cluster near the top of the scale and can't go above 10, so a normal curve is only a rough fit. The score ticks show where it's off.
- **Hidden lists still built:** the anime list for every tag is created even while hidden. For a very large library, each `<ul>` could be created only when its row is first clicked.
- **Spoiler tags are counted:** tags with `isMediaSpoiler` are treated like any other tag. Filtering them out is a one-line check in `tallyTags()`.