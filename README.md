# Journal_Display

Enter a journal article (DOI, link or title) and get a network map of the papers that cite it. Lines between papers show where they also cite each other.

## Run it

Download the repo and open `index.html` in a browser. There is nothing to install or build. You need an internet connection for the citation data.

## What the map shows

- **Network:** your article is in the centre. Papers that cite each other are pulled together; papers with no links to the others sit on the outer ring.
- **Timeline:** papers are placed by publication year. Height has no meaning.
- Darker circles are newer (lighter in dark mode). Larger circles are cited more.

It loads the 300 most cited papers first, or the newest if you choose. **Load more papers** adds up to 300 at a time. Links are only drawn between papers already loaded.

## Where the data comes from

[OpenAlex](https://openalex.org), an open index of scholarly work. Google Scholar has no public API and blocks automated access, so the app can't use it. Google Scholar usually finds more citations, especially books, theses and work not in English, so treat the map as a large sample and not a complete count. ScienceDirect links are matched to a DOI through Crossref.

OpenAlex allows a limited number of free requests a day. If you reach the limit, add a free API key under **Settings**. It is kept in your browser, never in this repo.

## Code

| File | Job |
| --- | --- |
| `js/identify.js` | Works out what was pasted in |
| `js/openalex.js` | Fetches citation data; replace this to use another source |
| `js/network.js` | Works out who cites whom |
| `js/map.js` | Draws the map |
| `js/app.js` | Connects the page to the rest |

Run the tests with `node --test` (Node 20 or later). `vendor/` holds D3 (ISC licence) and the Schibsted Grotesk font (Open Font License).
