# Battle Cats website

Personal static site on Netlify. Plain HTML, CSS and JS: no framework, no build step. The owner is a beginner, so keep it simple and explain changes.

## Files

| Path | Purpose |
| --- | --- |
| `index.html`, `style.css` | The site |
| `app.js` | Theme, tabs and the Gacha Schedule. Also the helpers the other pages use |
| `tracker.js` | The Seed Tracker page: Track A / B, Find My Seed, Find a Cat, and the wishlist |
| `painted.js` | Motion for the Painted Cats background style (layers in `images/painted/`). Decoration only |
| `seed-engine.js` | Seed Tracker maths: `SeedEngine.generateTrack` and `SeedEngine.findCatAcrossBanners` |
| `seed-seeker-worker.js` | Seed Finder, runs as a Web Worker. Its messages are described at the top of the file |
| `cat-stats-engine.js` | Cat Stats maths: `CatStats.getForm` and `CatStats.compute`. How to use it is at the top of the file |
| `cat-stats.js` | The Cat Stats page, stat sheet, Compare and the Quick-Peek drawer |
| `sw.js` | Keeps a copy of the site for use offline. Registered in `app.js` |
| `images/banners/` | Banner pictures (860 x 240), supplied by the owner |
| `data/gacha.json` | Generated banner data. Do not edit by hand |
| `data/cat-stats.json` | Generated raw cat stats. Do not edit by hand |
| `data/uber-ranking.json` | The Uber ranking from Nio's video. Written by hand, no updater touches it |
| `scripts/update_gacha.py` | Downloads `bc-en.yaml` and builds `data/gacha.json` |
| `scripts/update_cat_stats.py` | Builds `data/cat-stats.json` from battlecatsinfo and `bc-en.yaml` |
| `tests/` | Updater tests, using made-up banners and cats |
| `scripts/test_seed_engine.mjs` | Seed maths tests, with expected answers printed by godfat's own code |
| `scripts/test_cat_stats.mjs` | Cat Stats tests on real cats, with expected answers printed by battlecatsinfo's own code |
| `.github/workflows/update-cat-stats.yml` | Runs the cat stats updater once a week, or on demand |
| `.github/workflows/update-gacha.yml` | Runs the updater every 12 hours, or on demand |
| `netlify.toml` | Publish folder and the skip-deploy rule |

## Commands

- Preview: `python3 -m http.server`, then open http://localhost:8000 (opening the file directly will not load data)
- Update data: `pip install pyyaml`, then `python scripts/update_gacha.py` or `python scripts/update_cat_stats.py`
- See the source's structure: `python scripts/update_gacha.py --inspect`
- Test: `python -m unittest discover tests`, `node scripts/test_seed_engine.mjs` and `node scripts/test_cat_stats.mjs`

Never read all of `bc-en.yaml` into context, and never commit it.

## Source format

Checked against the real file in December 2026: `events` (`start_on`, `end_on`, `id`, `name`, `version`, `uber`, `guaranteed`, `step_up`, `platinum`), `gacha` (`cats`, `series_id`, `name`) and `cats` (`name`, `rarity`). Card titles come from `series_id` (`SERIES_NAMES`). Fest type comes from the exclusives in the pool. `events.name` is only the in-game tagline.

## Banner artwork

Pictures in `images/banners/` come first. To add one, save it there and add the banner name to `BANNER_ART` in `app.js`. Use the `gacha_id` instead when the cats on the picture change every run (Ultra 4 Selection, Best of the Best). Other banners use `banner_image` from the wiki:

The updater asks the Miraheze wiki for `Gatya_bnr{id}_en.png`, then `Gatya_bnr{id}.png`, and reuses links already in `gacha.json`. **Not verified:** the wiki's bot check returned 403 to the cloud session that wrote this, so the naming has not been tested against the live API. If the lookup fails, `banner_image` is null and the card shows no picture.

## Merging

Banners with the same name and end date become one card: the entry with the most Ubers, with the earliest start date. Different end dates stay separate.

Guaranteed and Step-Up often run for only part of the banner, so each has its own start and end. It ends when a later entry of the group begins without it. `extraPhase()` in `app.js` checks them. Known gap: `rates` and `pools` come from one entry of the group.

## data/gacha.json

`{ last_updated, cats: {}, banners: [], permanent: [] }`, with one banner or cat per line. `cats` maps each cat ID in the pools to `{ name, rarity }` (2 = Rare, 3 = Super Rare, 4 = Uber Rare, 5 = Legend Rare), plus `exclusive: true` for the limited cats godfat's site highlights. `last_updated` is UTC, or null before the first run. `permanent` holds one Platinum Capsule and one Legend Capsule (the version with the most Ubers) and anything longer than 180 days. Each banner:

| Field | Meaning |
| --- | --- |
| `id` | Unique event key from the source |
| `gacha_id` | The gacha pool number |
| `name` | Banner set name, such as Epicfest or Xmas Gals |
| `description` | The in-game tagline, shown under the title |
| `start_date`, `end_date` | `YYYY-MM-DD`, in the visitor's local time. Banners start at 11:00 AM and end at 10:59 AM |
| `guaranteed`, `step_up` | Booleans |
| `guaranteed_start`, `guaranteed_end`, `step_up_start`, `step_up_end` | When it is on, or null. Same 11:00 AM and 10:59 AM rule |
| `fest_type` | `"uberfest"`, `"epicfest"`, `"superfest"` or null |
| `uber_rate` | Percent, such as `5.0`, or null |
| `ubers` | Uber names in the pool |
| `banner_image` | Wiki image URL, or null |
| `rates` | `rare`, `super`, `uber`, `legend`, out of 10000 |
| `pools` | Cat IDs for `rare`, `super`, `uber`, `legend`. The game picks by position, so never sort or de-duplicate them. All empty if the source has an unknown cat |

## data/cat-stats.json

`{ curves: {}, cats: {} }`, one cat per line, about 390 KB (57 KB compressed), so load it only when it is needed. Each cat: `rarity` (0 = Normal, 1 = Special, then as in `gacha.json`), `max` level, `curve` (growth), `forms`, and sometimes `talents` and `egg`. The form keys are listed at the top of `cat-stats-engine.js`; 0 or empty values are left out. There is no date in it, so the updater can compare the text and write only real changes.

- **IDs:** battlecatsinfo counts cats from 0, godfat and `gacha.json` from 1. The updater adds 1, also to the spirit in Conjure (ability 43). Only the icon folders keep the 0-based number: use `CatStats.iconUrl`.
- The game version is Japan's in battlecatsinfo and English in godfat. Only English cats, forms and talents are kept, but a rebalanced cat can show Japan's numbers early. The updater warns about each difference and stops if there are many.
- Spirits have no English name, so they are called "(summoner) (Spirit)". Anything else without one is "Cat 674 (Form 1)".
- `allTreasures: false` removes treasures only. The Research upgrade is not a treasure and stays maxed.

## data/uber-ranking.json

`{ source, ranking }`, best first. Each line: `rank`, `id` (the site's cat ID), `name`, and `time`, the second in the video where that cat starts. It came from a list of timestamps the owner pasted. Two cats have `id: null` because the English data does not have them; they keep their number, so the other ranks match the video. Ubers missing from it show "Not ranked". For a newer ranking, replace the lines and `source`; the total is counted from the list.

## Theme

The default is Charcoal Gold on the Minimal background. The page switcher (`.site-tabs`) is pinned under the header up to 768px and a left sidebar from 1000px. The spotlight ticker is hidden in the Layout section of `style.css`.

The font is Be Vietnam Pro, from the Google Fonts link in `index.html`. `--title` (titles) and `--sans` (the rest) in `style.css` choose it. Its digits are not equally wide, so countdowns and live stats use Inter.

The customizer sets `--bg-start`, `--bg-end` and `--accent`, saved in `localStorage` as `bc-theme`. `app.js` works out `--text` and `--on-accent` from them so text stays readable. Other colors in `style.css` derive from these.

Rarity colors (`--rare` slate, `--super` teal, `--uber` amber, `--legend` violet, `--exclusive` pink) stay the same on every page theme. Track cells are tinted dark glass with white text on every theme. A rich tint with a glow means an Uber, Legend or exclusive you roll yourself.

## Background

`.backdrop` (fixed, behind the page) holds the glows, dot grid, stars and grain. The dial is added to each `.hero` by `makeDials()` in `app.js`. The style picked in Customize Colors is saved as `bc-backdrop` and set as `data-backdrop` on `<html>`; `style.css` decides which layers each style shows.

`dropBackdrop()` in `app.js` moves the background down a little as you scroll (not for reduced motion).

Stage backgrounds are the `STAGES` list in `app.js`, saved as `stage-<id>`. Each picture in `images/stages/` (supplied by the owner) is the original next to its mirror image, so it repeats without a seam.

## Seed Tracker

- Everything in the `tracker` object is saved in `localStorage` as `bc-tracker`: seed, last cat, banner, Undo history, wishlist, saved seeds and options.
- The saved seed in use (`tracker.profile`) follows rolls and Undo. A typed or newly found seed detaches from it, so it is never overwritten by accident. Keep `last` with the seed: it decides whether 1A is a duplicate.
- Change the seed only through `goTo()`, which also records Undo.
- `makeCombo()` is the cat search box used in all three places.
- Schedule cards call `trackBanner()` and `wishlistBadge()` from `tracker.js`. The badge looks 30 rolls ahead.
- In Find My Seed, the checkbox for the skipped Guaranteed Uber matters: that Uber moves the seed on by one.

## Cat Stats

- Addresses: `#stats`, `#stats/cat-26`, `#stats/compare-26-544`. IDs are the site's (from 1), so battlecatsinfo's 543 is 544 here. `showTab()` reads the part before the slash, `route()` in `cat-stats.js` reads the rest.
- `cat-stats.js` shares one name with the other files: `CatPages.peek(catId)` opens the drawer. `load()` is the only place that downloads `data/cat-stats.json`, once.
- The preferred level is saved as `bc-stats-level`. Cards and sorting always use level 30.
- Closing a sheet opened from the list goes Back, so the scroll position stays.
- In Compare each cat has its own level. Sync Levels is off until pressed.
- In `STATS`, `better` says whether Compare highlights the higher (1) or lower (-1) number.
- Spirits and the nameless dummy (cat 674) are left out of the list, but a direct link to them works.
- The stats button on a track cell is next to the cat's button, not inside it, so it can never roll the cat.
- Chip texts such as "Freeze 40% (3.0s)" are `short` in the engine; the full sentence is `text`.

## Offline

`sw.js` takes site files and data from the network first and uses the saved copy only when offline, so a deploy shows up at once. Cat pictures are saved copy first. Add a new site file to `APP` in `sw.js` as well as to `netlify.toml`. There is no web app manifest yet.

## Schedule tabs

`state.tab` is `all` or one group. It starts on All and is not saved.

## Netlify credits

300 free credits a month at 15 per production deploy is 20 deploys.

- The updater writes only when banner data changes. Banners that merely expired do not count, because the page hides them itself.
- `netlify.toml` skips the deploy unless a site file changed. A new top-level file the site needs must be added to that `ignore` list.
- Group site edits into one push.

GitHub may pause scheduled workflows after 60 days without repository activity. Re-enable them on the Actions tab.

## Roadmap

- **Stages tab:** add `<a href="#stages" data-tab="stages">` and `<main class="wrap" data-view="stages">` in `index.html`. `showTab()` handles the switching. Put its data in its own `data/stages.json`.
