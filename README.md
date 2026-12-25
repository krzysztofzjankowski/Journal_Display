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
  Point at a tile and press the square button beside it to box it up: the papers citing it move in around it, with a boundary drawn round them, and anything in the way moves aside. You can box up several. A paper citing two of them sits between, inside both boundaries. Dragging the paper a box is built on moves the whole box. Press the button again to undo a box and send its tiles back where they were. **Reset tiles** removes the boxes.
  **Spread Visible Tiles** spaces the papers still showing evenly round the whole circle, closing the gaps left by filters. Each stays in its year's ring, and boxes stay together. Papers that come back afterwards are given room. **Reset tiles** undoes this too.
- Lines have an arrowhead at the paper being cited, so they point from the citing paper to the one it cites.
- **Linear:** papers are grouped by publication year, with the most cited nearest the middle.
- **Groups:** each connected group is in a block of its own, with linked papers close together. Groups are numbered from the biggest down and named after the paper cited most by others in the group (or in all literature, if that's a tie). A connected group is a set of papers joined by any chain of citations, in either direction, so one citation is enough to join two groups. The central article isn't shown, nor are papers linked to no others: a count above the map says how many articles are not grouped. Groups are worked out again when you move a slider. You can drag tiles here too.
- **Clusters:** the five papers under **Most cited here**, each inside a coloured boundary with the papers citing it and named after its title. A paper citing two of them appears once, between them and outlined in both colours. A boundary never takes in a paper that isn't in its cluster. The central article isn't shown, and a count above the map says how many articles are in none of the five. Dragging a cluster's main paper moves the whole cluster.
- The band across the top shows the year: darker is newer. Larger tiles are cited by more of the other papers on the map, not more in all literature, so sizes change as you load papers or layers.

## Network layers

The **Network Layers** slider sets how many citation steps out from your article the map goes.

1. Papers citing your article.
2. Adds papers citing those.
3. Adds papers citing layer 2.

Papers from layers 2 and 3 have a coloured dot on the corner. Each paper belongs to the nearest layer it can, judged by the papers loaded. Citations multiply quickly, so layers 2 and 3 each show up to 150 papers: the most cited, or the newest if you choose. They are found from the papers already on the map, not from every paper that exists.

## Showing only well-cited papers

A yellow **Key Development Paper** sign appears in the top bar when the network showing is sparse (density 0.1% or less) and a central article has 1,000 or more citing papers. It names the paper cited most by the others showing; click it to select that paper. Density falls as more papers are loaded, so it often appears only after **Load more papers**.

The column on the right, **Network and Cluster Characteristics**, sums up the papers showing on the map, and changes as you move the sliders. Central articles and citations of them aren't counted. A cluster is a paper cited by at least as many others here as the **Cited by [Minimum] Papers Here** slider says (one, when it's at All), with the papers citing it. **Citations in Common** needs two or more central articles: it shows how many papers cite all of them, as a share of every paper citing any of them and of each one's own total. Unlike the other figures it counts everything OpenAlex lists, not only the papers loaded. The clustering coefficient is the share of pairs of papers linked to the same paper that are also linked to each other.

The **Cited by at least in all literature** slider hides papers cited fewer times than you choose, from 1 up to 1,000 or more. All the way left shows everything. Your article always stays. It uses each paper's total citations in OpenAlex, and applies to the map, the list and the CSV. In the network view, tiles keep their places when others are hidden, unless a whole year goes and the rings close up. The linear view always closes up.

## Choosing years

The **Years** slider has two dots: the left one sets the earliest year shown and the right one the latest. Put them together to see a single year. Papers with no date show only while the slider covers every year. In the network view, only years with a paper showing get a ring, so the map gains and loses rings as you drag. It works alongside **Cited by at least in all literature**, and also applies to the list and the CSV.

## Cluster size

The **Cited by [Minimum] Papers Here** slider goes by citations between the papers on the map. At 3, you see only papers cited by at least three others here, and the papers citing them. All the way left shows everything, and the top end is the most citations any paper has on the map. Citing a central article doesn't count, since every paper does that. It looks only at papers the other sliders leave showing, so narrowing the years can shrink a cluster.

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
