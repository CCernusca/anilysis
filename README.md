# AniLysis

<img src="static/assets/logo.svg" alt="Logo" width="50%">

A static webapp made using HTML, CSS and JS which fetches a user's watched anime from their AniList profile and analyses tags and score distributions.

![Demo image of the webapp in use](static/assets/demo-use.png)
*Demo image of the webapp in use*

## Structure

The webapp consists of:

- A topbar, containing a text input for the user's AniList username, a slider for the tag community acceptance cutoff and a dropdown for filtering by anime status, as well as the "Fetch" button for getting the analysis results.
- A main section, in which either a prompt for the user to enter their username or an interactive breakdown of the user profile's tags and scores.
- A modal which shows a detailed normal distribution of scores across a selected tag.

## Usage

The webapp can simply be opened in Github pages from the [link in the repository's description](https://ccernusca.github.io/anilysis/).

The user has the following options for interaction with the webapp:

- The user must enter their AniList username in the topbar text input. Their AniList profile must be set to 'public'.
- The user can customise the cutoff point for tags to be attributed to an anime (based on community acceptance of the tag). Defaults to 90%.
- The user can open a dropdown to filter anime based on their status by unchecking or checking checkboxes for each status.
- The user presses the "Fetch" button to start the webapp analysis of the user's profile.
- The user can then scroll through the analysis results.
  - By clickling on a tag entry, the user can see all anime which include this tag.
  - By clicking on a small score distribution, the user can open a large modal to view the distribution in more detail.

Selection choices can be altered after fetching, and results will be recomputed on the fly without new fetches.

![Demo image showing animes being filtered](static/assets/demo-selection.png)
*Demo image showing animes being filtered*

## Results

The webapp shows a breakdown of the user profile's anime by tags. It outputs a summary of the user's anime as well as an ordered list of tags.
If the user cannot be found, an error message is shown instead.

### Summary

The summary section at the top of the main results shows the following informations:

- The number of anime in the user's profile, as well as how many of them meet the status filter requirements.
- The number of found tags (community acceptance needs to exceed the cutoff) across all anime.
- A statistical breakdown of a normal distribution of scores across all scored anime:
  - Number of scored anime (n).
  - Average score across all anime (µ).
  - Standard deviation of scores (σ).
- Furthermore, a legend for reading the score distributions of individual tags in the tag breakdown is shown.

### Tag breakdown

The user can select the parameter by which the tags in the breakdown should be ordered and asc/desc, with the following options:

- Anime (How many anime the tag occurs in)
- Alphabetical
- Average score
- Standard deviation (of scores)
- Scored anime (How many anime which the tag occurs in are scored)

![Demo image showing different order options for tags](static/assets/demo-order.png)
*Demo image showing different order options for tags*

An ordered list of all tags which appear in any of the user's anime is shown, with the following informations for each anime:

- Tag name
- Tag type
- Number of anime which include the tag
- Average score of animes
- Standard deviation of scores
- Number of anime which are scored
- Graph of a normal distribution for scores of anime with the tag, as well a distribution of scores for all anime of any tag, for comparison

The user can click on any of the listed tags to open a dropdown list of all anime which include the selected tag. Shown for each anime are:

- Name
- Score (if scored, else '-')
- Community acceptance of the tag
- Link to the AniList page of the anime (by clicking on the name)

![Demo image showing anime dropdown for a tag](static/assets/demo-anime.png)
*Demo image showing anime dropdown for a tag*

### Score distribution modal

The user can click on the score distribution of any of the tags to open a more detailed modal view. The following things are shown:

- Same basic information on the tag as in the list.
- A legend explaining all elements in the graph.
- A bigger view of both normal distributions: Scores across scored anime with theselected tag (solid blue), and scores across all scored anime.
- Hovering over any of the curves shows the distribution properties.
- Vertical marks for the average score and the 1-standard-deviation range.
- A labeled horizontal axis for scores from 0 to 10 with gridlines on the graph.
- Individual ticks for every anime which includes the selected tag, showing actualscores on the axis.
- Hovering over a tick shows more information on the anime.

![Demo image showing distribution modal for a tag](static/assets/demo-modal.png)
*Demo image showing distribution modal for a tag*

## Workflow

- First of all, the webapp tries to fetch the user's AniList profile, outputting an error message if an error occurs.
- Secondly, fetched anime are filtered by statuses.
- Thirdly, each anime's tags are tallied based on the acceptance cutoff, and a list of tags is stored with an occurence count, as well as a list of all animes which contain the tag. The tags are sorted by setting.
- A normal distribution is fit to the scores of each tag.
- A feedback message on the number of anime and tags, and scores, is shown.
- Finally, the list structure of tags and their anime is generated, including a svg graph of their score normal distribution (and the base normal distribution for all tags).
- The big distribution svg is generated live every time the modal is opened.

## Setup

This is a static site — no build step or dependencies.

Serve the project root with any static file server, for example:

```bash
npx serve .
# or
python -m http.server 8000
```

Then open the printed local URL in your browser.

Opening `index.html` directly via `file://` also works in most browsers since the app only makes external `fetch` calls to AniList's API.

See [ARCHITECTURE.md](ARCHITECTURE.md) for technical details.
