// The classics on the Library's shelf: Standard Ebooks editions (standardebooks.org) of books anyone may read,
// copy and share, nearly everywhere.
//
// Standard Ebooks only publishes books in the United States public domain, and dedicates its own work
// on them (the proofreading, the markup, the covers) to the public domain under CC0. A book joins this
// list only if, as well, its author and its translator died more than 70 years ago, so it's free in
// the UK, the EU and the other countries where copyright lasts 70 years after death. Books that are
// free only in the US stay off: Hemingway, Faulkner, Christie, T. S. Eliot, Wodehouse, and We in
// Gregory Zilboorg's translation. `died` records the latest death among a book's authors and
// translators, and scripts/classics-check.ts holds every book to the rule.
//
// `npm run classics:import` reads these books from Standard Ebooks' repositories on GitHub; see
// docs/classics.md.

export interface ClassicTitle {
  // The book's address in the circle, /classics/<id>. Keep it once the book is live: readers' places in
  // it are saved under it.
  id: string
  // Its path on standardebooks.org after /ebooks/. Its repository on GitHub is this path with "/" as "_".
  source: string
  // Genres from SUGGESTED_GENRES (lib/community/genres.ts), so the Library can filter the shelf by genre.
  genres: string[]
  // The year the last of its authors and translators died.
  died: number
  // False when the painting on Standard Ebooks' cover is free only in the US (its painter died less
  // than 70 years ago, or no one knows when), so the book gets a typeset cover instead. Check the
  // cover credit the import prints for every new book.
  coverArt?: false
}

export const CLASSIC_TITLES: ClassicTitle[] = [
  // Fantasy
  { id: "alices-adventures-in-wonderland", source: "lewis-carroll/alices-adventures-in-wonderland/john-tenniel", genres: ["Fantasy", "Young Adult", "Humor"], died: 1898 },
  { id: "the-wonderful-wizard-of-oz", source: "l-frank-baum/the-wonderful-wizard-of-oz", genres: ["Fantasy", "Young Adult", "Adventure"], died: 1919 },
  { id: "the-worm-ouroboros", source: "e-r-eddison/the-worm-ouroboros", genres: ["Fantasy", "Adventure"], died: 1945 },
  { id: "phantastes", source: "george-macdonald/phantastes", genres: ["Fantasy"], died: 1905 },

  // Science fiction
  { id: "the-time-machine", source: "h-g-wells/the-time-machine", genres: ["Science Fiction"], died: 1946 },
  { id: "the-war-of-the-worlds", source: "h-g-wells/the-war-of-the-worlds", genres: ["Science Fiction", "Thriller"], died: 1946 },
  { id: "frankenstein", source: "mary-shelley/frankenstein", genres: ["Science Fiction", "Horror"], died: 1851 },

  // Romance
  { id: "pride-and-prejudice", source: "jane-austen/pride-and-prejudice", genres: ["Romance", "Literary Fiction", "Humor"], died: 1817 },
  { id: "persuasion", source: "jane-austen/persuasion", genres: ["Romance", "Literary Fiction"], died: 1817 },
  { id: "emma", source: "jane-austen/emma", genres: ["Romance", "Cozy", "Humor"], died: 1817 },
  { id: "jane-eyre", source: "charlotte-bronte/jane-eyre", genres: ["Romance", "Literary Fiction"], died: 1855 },
  { id: "wuthering-heights", source: "emily-bronte/wuthering-heights", genres: ["Romance", "Literary Fiction"], died: 1848 },
  { id: "north-and-south", source: "elizabeth-gaskell/north-and-south", genres: ["Romance", "Literary Fiction"], died: 1865 },

  // Mystery
  { id: "the-adventures-of-sherlock-holmes", source: "arthur-conan-doyle/the-adventures-of-sherlock-holmes", genres: ["Mystery", "Short Story"], died: 1930 },
  { id: "the-hound-of-the-baskervilles", source: "arthur-conan-doyle/the-hound-of-the-baskervilles", genres: ["Mystery", "Thriller"], died: 1930 },
  { id: "the-moonstone", source: "wilkie-collins/the-moonstone", genres: ["Mystery"], died: 1889 },

  // Thriller
  { id: "the-thirty-nine-steps", source: "john-buchan/the-thirty-nine-steps", genres: ["Thriller", "Adventure"], died: 1940 },
  { id: "the-riddle-of-the-sands", source: "erskine-childers/the-riddle-of-the-sands", genres: ["Thriller", "Adventure"], died: 1922 },
  { id: "the-scarlet-pimpernel", source: "baroness-orczy/the-scarlet-pimpernel", genres: ["Adventure", "Historical Fiction", "Romance"], died: 1947 },

  // Horror
  { id: "dracula", source: "bram-stoker/dracula", genres: ["Horror"], died: 1912 },
  { id: "jekyll-and-hyde", source: "robert-louis-stevenson/the-strange-case-of-dr-jekyll-and-mr-hyde", genres: ["Horror", "Mystery"], died: 1894 },
  { id: "the-turn-of-the-screw", source: "henry-james/the-turn-of-the-screw", genres: ["Horror"], died: 1916 },
  { id: "le-fanu-short-fiction", source: "j-sheridan-le-fanu/short-fiction", genres: ["Horror", "Short Story", "Mystery"], died: 1873 },
  { id: "lovecraft-short-fiction", source: "h-p-lovecraft/short-fiction", genres: ["Horror", "Short Story", "Science Fiction"], died: 1937 },

  // Literary fiction
  // The cover is Francis Cugat's Celestial Eyes; Cugat died in 1981.
  { id: "the-great-gatsby", source: "f-scott-fitzgerald/the-great-gatsby", genres: ["Literary Fiction", "Romance"], died: 1940, coverArt: false },
  { id: "mrs-dalloway", source: "virginia-woolf/mrs-dalloway", genres: ["Literary Fiction"], died: 1941 },
  { id: "to-the-lighthouse", source: "virginia-woolf/to-the-lighthouse", genres: ["Literary Fiction"], died: 1941 },
  { id: "middlemarch", source: "george-eliot/middlemarch", genres: ["Literary Fiction", "Romance"], died: 1880 },
  { id: "moby-dick", source: "herman-melville/moby-dick", genres: ["Literary Fiction", "Adventure"], died: 1891 },

  // Historical fiction
  { id: "a-tale-of-two-cities", source: "charles-dickens/a-tale-of-two-cities", genres: ["Historical Fiction"], died: 1870 },
  // Translated by William Robson (died 1863).
  { id: "the-three-musketeers", source: "alexandre-dumas/the-three-musketeers/william-robson", genres: ["Historical Fiction", "Adventure"], died: 1870 },
  { id: "ivanhoe", source: "walter-scott/ivanhoe", genres: ["Historical Fiction", "Adventure", "Romance"], died: 1832 },

  // Young adult
  { id: "anne-of-green-gables", source: "l-m-montgomery/anne-of-green-gables", genres: ["Young Adult", "Cozy", "Humor"], died: 1942 },
  { id: "little-women", source: "louisa-may-alcott/little-women", genres: ["Young Adult", "Cozy"], died: 1888 },
  { id: "the-secret-garden", source: "frances-hodgson-burnett/the-secret-garden", genres: ["Young Adult", "Cozy"], died: 1924 },

  // Short stories
  { id: "dubliners", source: "james-joyce/dubliners", genres: ["Short Story", "Literary Fiction"], died: 1941 },
  { id: "poe-short-fiction", source: "edgar-allan-poe/short-fiction", genres: ["Short Story", "Horror", "Mystery"], died: 1849 },
  // Chekhov died in 1904; Constance Garnett, his translator, in 1946.
  { id: "chekhov-short-fiction", source: "anton-chekhov/short-fiction/constance-garnett", genres: ["Short Story", "Literary Fiction"], died: 1946 },
  { id: "o-henry-short-fiction", source: "o-henry/short-fiction", genres: ["Short Story", "Humor"], died: 1910 },

  // Poetry
  // The cover is Margaret C. Cook's 1913 illustration, and when she died isn't recorded.
  { id: "leaves-of-grass", source: "walt-whitman/leaves-of-grass", genres: ["Poetry"], died: 1892, coverArt: false },
  { id: "keats-poetry", source: "john-keats/poetry", genres: ["Poetry"], died: 1821 },
  { id: "shakespeare-poetry", source: "william-shakespeare/poetry", genres: ["Poetry"], died: 1616 },

  // Memoir
  { id: "narrative-of-the-life-of-frederick-douglass", source: "frederick-douglass/narrative-of-the-life-of-frederick-douglass", genres: ["Memoir"], died: 1895 },
  { id: "the-autobiography-of-benjamin-franklin", source: "benjamin-franklin/the-autobiography-of-benjamin-franklin", genres: ["Memoir"], died: 1790 },
  { id: "up-from-slavery", source: "booker-t-washington/up-from-slavery", genres: ["Memoir"], died: 1915 },

  // Essays
  { id: "walden", source: "henry-david-thoreau/walden", genres: ["Essays", "Memoir"], died: 1862 },
  // Translated by George Long (died 1879).
  { id: "meditations", source: "marcus-aurelius/meditations/george-long", genres: ["Essays"], died: 1879 },
  { id: "emerson-essays", source: "ralph-waldo-emerson/essays", genres: ["Essays"], died: 1882 },

  // Humor
  { id: "three-men-in-a-boat", source: "jerome-k-jerome/three-men-in-a-boat", genres: ["Humor", "Cozy"], died: 1927 },
  { id: "the-importance-of-being-earnest", source: "oscar-wilde/the-importance-of-being-earnest", genres: ["Humor", "Romance"], died: 1900 },
  { id: "the-adventures-of-tom-sawyer", source: "mark-twain/the-adventures-of-tom-sawyer", genres: ["Humor", "Adventure", "Young Adult"], died: 1910 },

  // Adventure
  { id: "treasure-island", source: "robert-louis-stevenson/treasure-island", genres: ["Adventure", "Young Adult"], died: 1894 },
  // Dumas died in 1870; the translation is the anonymous one Chapman and Hall published in 1846. The
  // cover is Mead Schaeffer's 1928 painting; Schaeffer died in 1980.
  { id: "the-count-of-monte-cristo", source: "alexandre-dumas/the-count-of-monte-cristo/chapman-and-hall", genres: ["Adventure", "Historical Fiction"], died: 1870, coverArt: false },
  // Verne died in 1905; George Makepeace Towle, his translator, in 1893.
  { id: "around-the-world-in-eighty-days", source: "jules-verne/around-the-world-in-eighty-days/george-makepeace-towle", genres: ["Adventure"], died: 1905 },
  { id: "king-solomons-mines", source: "h-rider-haggard/king-solomons-mines", genres: ["Adventure"], died: 1925 },
  { id: "the-call-of-the-wild", source: "jack-london/the-call-of-the-wild", genres: ["Adventure"], died: 1916 },

  // Cozy
  { id: "cranford", source: "elizabeth-gaskell/cranford", genres: ["Cozy", "Humor"], died: 1865 },
  // The cover is Paul Bransom's 1913 illustration; Bransom died in 1979.
  { id: "the-wind-in-the-willows", source: "kenneth-grahame/the-wind-in-the-willows", genres: ["Cozy", "Fantasy"], died: 1932, coverArt: false },
]
