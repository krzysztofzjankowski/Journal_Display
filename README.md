# Journal_Display

Enter a journal article (DOI, link or title) and get a network map of the papers that cite it. Lines between papers show where they also cite each other.

## Run it

Download the repo and open `index.html` in a browser. There is nothing to install or build. You need an internet connection for the citation data.

## What the map shows

Each paper is drawn as a small front page: journal, year, title, authors, the first sentence of the abstract and how often it is cited. Point at one to read it alongside every paper on the map that cites it, or zoom in. When there are too many to fit, the most cited are shown. The central article shows only itself. About one paper in five has no abstract in OpenAlex, so its page leaves that part out.

- **Network:** your article is in the middle, in a circle labelled **Central Article**, with the papers around it in rings by year. The newest year is the ring nearest the middle, and older years are further out. Within a ring, papers sit as close as possible to the ones they are linked to.

  Click a paper to see its details beside the map. **Make this the centre** there redraws the map around it, and your browser's back button returns to the last one. If nothing cites a paper, it can't be the centre.

  Tick **Group by journal** to put papers in blocks by journal instead of rings by year, with the journal's name above. The blocks with most papers sit nearest the middle, newest papers first. Journals with only one paper on the map share a block at the bottom.

  Drag a paper into the **Central Article** circle to put it at the centre too. The papers citing it are loaded and added to the map, with links to it in pink. Drag it back out, or choose **Remove** beside the map, to undo that. You can also use **Add to the centre** in a paper's details. Added articles last until you reload or open another article.

  Drag a tile to move it: others make room, and papers linked to it lean the same way. Your layout is kept until you close the tab, including when you switch to the linear view, change layers or reload. **Reset tiles** undoes it. On a touchscreen, tap a tile before dragging it.
- **Linear:** papers are grouped by publication year, with the most cited nearest the middle.
- The band across the top shows the year: darker is newer. Larger pages are cited more.

## Layers

The **Layers** slider sets how many citation steps out from your article the map goes.

1. Papers citing your article.
2. Adds papers citing those.
3. Adds papers citing layer 2.

Papers from layers 2 and 3 have a coloured dot on the corner. Each paper belongs to the nearest layer it can, judged by the papers loaded. Citations multiply quickly, so layers 2 and 3 each show up to 150 papers: the most cited, or the newest if you choose. They are found from the papers already on the map, not from every paper that exists.

## Showing only well-cited papers

The **Cited by at least** slider hides papers cited fewer times than you choose, from 1 up to 1,000 or more. All the way left shows everything. Your article always stays. It uses each paper's total citations in OpenAlex, and applies to the map, the list and the CSV. In the network view, tiles keep their places when others are hidden, unless a whole year goes and the rings close up. The linear view always closes up.

## Choosing years

The **Years** slider has two dots: the left one sets the earliest year shown and the right one the latest. Put them together to see a single year. Papers with no date show only while the slider covers every year. In the network view, only years with a paper showing get a ring, so the map gains and loses rings as you drag. It works alongside **Cited by at least**, and also applies to the list and the CSV.

## Showing only clusters

Press **Only Show Clusters** to keep just the articles that another article on the map cites, and the articles citing them. Citing a central article doesn't count, since every paper on the map does. It looks only at papers the sliders leave showing, so narrowing the years can break up a cluster. Press it again to bring everything back.

The **Cluster Size** slider sets how many articles on the map must cite an article for its cluster to show. At 3, you see articles cited by at least three others here, and the ones citing them. It works with or without the button, and its top end is the most citations any article has on the map.

In the network view, the button also swaps the year rings for clusters. Each has a coloured boundary around an article and the ones citing it, and is named after the article cited. An article citing two or more clusters sits between them, inside every boundary it belongs to. The most cited articles on the map become clusters first, and more are added until every article is in at least one, so an article whose citers are all covered already may not get a cluster of its own. The colours only tell neighbouring clusters apart.

## How much it loads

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
| `js/rings.js` | Works out the rings of the network view |
| `js/journals.js` | Works out the journal blocks |
| `js/tile.js` | Draws one article as a front page |
| `js/map.js` | Arranges and draws the map |
| `js/app.js` | Connects the page to the rest |

After changing a CSS or JS file, raise the `?v=` number in `index.html` so browsers fetch the new version.

Run the tests with `node --test` (Node 20 or later). `vendor/` holds D3 (ISC licence) and the Schibsted Grotesk and Source Serif 4 fonts (Open Font License).
