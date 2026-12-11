# AniLysis

A static webapp made using HTML, CSS and JS which fetches a user's watched anime from their AniList profile and analyses tags and score distributions.

![Demo image of the webapp in use](static/assets/demo-use.png)
*Demo image of the webapp in use*

## Structure

The webapp consists of:

- A topbar, in which a text input for the user's AniList username, a slider for the tag community acceptance cutoff and a dropdown for the anime status, as well as the "Fetch" button for getting the analysis results.
- A main section, in which either a prompt for the user to enter their username or an analysis of the user's profile is displayed.

## Usage

The webapp can simply be opened in Github pages from the link in the repository's description.

The user has the following options for interaction with the webapp:

- The user must enter their AniList username in the topbar text input. Their AniList profile must be set to 'public'.
- The user can customise the cutoff point for tags to be attributed to an anime (based on community acceptance of the tag). Defaults to 90%.
- The user can open a dropdown to filter anime based on their status by unchecking or checking checkboxes for each status.
- The user presses the "Fetch" button to start the webapp analysis of the user's profile.
- The user can then scroll through the analysis results, which are output as a list of tags showing the tag name, tag type and the number of occurences of the tag, by which the list is ordered.

Selection choices can be altered after fetching, and animes and tags will be recomputed on the fly without new fetches.

![Demo image showing animes being filtered](static/assets/demo-selection.png)
*Demo image showing animes being filtered*

- The user can click on any of the listed tags to open a dropdown list of all anime which include the selected tag. For each anime, the name, community acceptance of the tag as well as a link to the AniList page of the anime (by clicking on the name) are provided.

![Demo image showing anime dropdown for a tag](static/assets/demo-anime.png)
*Demo image showing anime dropdown for a tag*

## Workflow

- First of all, the webapp tries to fetch the user's AniList profile, outputting an error message if an error occurs.
- Secondly, fetched anime are filtered by statuses.
- Thirdly, each anime's tags are tallied based on the acceptance cutoff, and a list of tags is stored with an occurence count, as well as a list of all animes which contain the tag.
- A feedback message on the number of anime and tags is shown.
- Finally, the list structure of tags and their anime is generated (tags are ordered by occurence count & alphabet, anime are ordered by tag community acceptance & alphabet).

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
