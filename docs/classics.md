# Classics in the Library

The Library holds **Classics** beside the books the circle has published and the EPUBs and PDFs readers add (choose Classics among where books come from to see only them): 58 public-domain books, from *Pride and Prejudice* to Chekhov's stories. Each has its own page at `/classics/<id>` for anyone signed in to the circle, and the e-reader opens it like any other book.

## Where they come from

Every classic is a [Standard Ebooks](https://standardebooks.org) edition. Standard Ebooks only publishes books in the United States public domain, proofreads them carefully, and dedicates its own work (the markup, the covers) to the public domain under CC0. Ascrivia doesn't need permission or a credit line, but each book's page names the edition and links to it anyway.

A book joins the shelf only if it's **free everywhere**, not just in the US: its author, and its translator if it has one, died more than 70 years ago, so it's free in the UK, the EU and the other countries where copyright lasts 70 years after death. That rule keeps out books that are free only in the US, like Hemingway, Faulkner, Christie, T. S. Eliot, Wodehouse, and *We* in Gregory Zilboorg's translation. A handful of countries protect works longer (Mexico, 100 years after death), which is why the pages say "in the US, and wherever copyright ends 70 years after its author's death" rather than "everywhere".

The covers follow the same rule. Standard Ebooks makes each cover from a public-domain painting, but a few of those paintings are free only in the US: Francis Cugat's for *The Great Gatsby*, Mead Schaeffer's for *The Count of Monte Cristo*, Paul Bransom's for *The Wind in the Willows*, and Margaret C. Cook's for *Leaves of Grass* (nobody has recorded when she died). Those four get a typeset cover instead. Pictures inside books are left out, which also keeps out illustrators who died more recently than their authors.

## How they're stored

Nothing about a classic is in the database. Each one is static files in `public/classics/`, which the circle's own server hands out with the rest of the app:

| File | What it is |
| --- | --- |
| `public/classics/<id>/book.json` | The book as the e-reader opens it: a cover page, then its chapters as the reader's HTML. |
| `public/classics/<id>/cover.jpg`, `cover@2x.jpg` | Standard Ebooks' cover at 242 × 363 and 484 × 726. Missing for the four typeset covers. |
| `lib/classics/catalog.json` | Every book's card: title, author, blurb, genres, length, and versions of its files. The Library sends this to browsers for its classics (about 7 KB gzipped). |
| `lib/classics/details.json` | Descriptions, contents and credits for each book's own page. Only the server reads it. |

All 58 come to about 48 MB of text (17 MB gzipped) and 6 MB of covers. A reader downloads one book when they press **Start reading**, typically 100 to 400 KB gzipped (O. Henry's collected stories, the largest, are 2 MB). Browsers keep each file for a year (the `headers()` in [`next.config.mjs`](../next.config.mjs)); the app asks for them with `?v=<version>`, so a re-imported book gets a new address.

Where a reader got to is saved on their device, under `classic:<id>`. Hearts and notes aren't offered on classics; the text is static files and nothing a reader does is written back.

## Adding or updating a book

1. Add it to [`scripts/classics/titles.ts`](../scripts/classics/titles.ts): an `id` (its address, which stays fixed once it's live), its path on standardebooks.org, one to three genres from the ones readers choose from, and `died`, the year the last of its authors and translators died.
2. Run `npm run classics:import`, or `npm run classics:import -- --only <id>` for one book. It makes a text-only shallow clone of the book's repository on GitHub (cached in `node_modules/.cache/ascrivia-classics`), fetches the cover from the book's page on standardebooks.org, converts it, and writes the files above. Standard Ebooks asks automated tools not to fetch its download and text pages, which is why the text comes from GitHub. `--refresh` fetches everything again.
3. Read the cover credit the import prints. If the painter died less than 70 years ago, or nobody knows when, set `coverArt: false` and run the import again.
4. Run `npm run test:classics`. It holds every book to the 70-year rule and checks that the files match the catalog and that the reader shows every chapter unchanged.
5. Open `/classics/<id>`, start reading, and page through a chapter or two, especially for poetry, plays and anything with tables.

## How a book is converted

[`scripts/classics/convert.ts`](../scripts/classics/convert.ts) reads the edition's `content.opf` (title, authors, translators, blurb, description), its table of contents, and the XHTML files in its spine.

- Chapters follow the table of contents, so a collection kept in one file still reads one poem or story at a time, and a part's title gets a page of its own.
- The title pages, imprint, colophon and copyright page are left out. The colophon still supplies the year the book first came out and who painted the cover.
- A chapter's own heading gives way to the reader's chapter title, which uses the table-of-contents wording ("I: Down the Rabbit-Hole").
- Poems keep their lines and indents (`reader-verse`, `reader-indent-1` to `-4`). Plays become speeches led by the speaker's name in small capitals (`reader-speech`, `reader-persona`). Other tables stay tables. Endnote markers stay as superscript numbers, and the endnotes are the book's last chapter.
- The HTML is stored exactly as the reader's sanitizer (`lib/reader-book.ts`) writes it, and the sanitizer allows these classes, so nothing changes when a page is shown.
