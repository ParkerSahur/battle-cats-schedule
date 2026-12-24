# Battle Cats website

Personal static site on Netlify. Plain HTML, CSS and JS: no framework, no build step. The owner is a beginner, so keep it simple and explain changes.

## Files

| Path | Purpose |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The site |
| `data/gacha.json` | Generated banner data. Do not edit by hand |
| `scripts/update_gacha.py` | Downloads `bc-en.yaml` and builds `data/gacha.json` |
| `tests/test_update_gacha.py` | Updater tests, using made-up banners |
| `.github/workflows/update-gacha.yml` | Runs the updater every 12 hours, or on demand |
| `netlify.toml` | Publish folder and the skip-deploy rule |

## Commands

- Preview: `python3 -m http.server`, then open http://localhost:8000 (opening the file directly will not load data)
- Update data: `pip install pyyaml`, then `python scripts/update_gacha.py`
- See the source's structure: `python scripts/update_gacha.py --inspect`
- Test: `python -m unittest discover tests`

Never read all of `bc-en.yaml` into context, and never commit it.

## Source format

Checked against the real file in December 2026: `events` (`start_on`, `end_on`, `id`, `name`, `version`, `uber`, `guaranteed`, `step_up`, `platinum`), `gacha` (`cats`, `series_id`, `name`) and `cats` (`name`, `rarity`). Card titles come from `series_id` (`SERIES_NAMES`). Fest type comes from the exclusives in the pool. `events.name` is only the in-game tagline.

## Banner artwork

The updater asks the Miraheze wiki for `Gatya_bnr{id}_en.png`, then `Gatya_bnr{id}.png`, and reuses links already in `gacha.json`. **Not verified:** the wiki's bot check returned 403 to the cloud session that wrote this, so the naming has not been tested against the live API. If the lookup fails, `banner_image` is null and the card shows no picture.

## Merging

Banners with the same name and end date become one card: the entry with the most Ubers, with the earliest start date. Different end dates stay separate.

## data/gacha.json

`{ last_updated, banners: [], permanent: [] }`. `last_updated` is UTC, or null before the first run. `permanent` holds one Platinum Capsule and one Legend Capsule (the version with the most Ubers) and anything longer than 180 days. Each banner:

| Field | Meaning |
| --- | --- |
| `id` | Unique event key from the source |
| `gacha_id` | The gacha pool number |
| `name` | Banner set name, such as Epicfest or Xmas Gals |
| `description` | The in-game tagline, shown under the title |
| `start_date`, `end_date` | `YYYY-MM-DD`, in the visitor's local time. Banners start at 11:00 AM and end at 10:59 AM |
| `guaranteed`, `step_up` | Booleans |
| `fest_type` | `"uberfest"`, `"epicfest"`, `"superfest"` or null |
| `uber_rate` | Percent, such as `5.0`, or null |
| `ubers` | Uber names in the pool |
| `banner_image` | Wiki image URL, or null |

## Theme

The customizer sets `--bg-start`, `--bg-end` and `--accent`, saved in `localStorage` as `bc-theme`. `app.js` works out `--text` and `--on-accent` from them so text stays readable. Other colors in `style.css` derive from these.

## Netlify credits

300 free credits a month at 15 per production deploy is 20 deploys.

- The updater writes only when banner data changes. Banners that merely expired do not count, because the page hides them itself.
- `netlify.toml` skips the deploy unless a site file changed. A new top-level file the site needs must be added to that `ignore` list.
- Group site edits into one push.

GitHub may pause scheduled workflows after 60 days without repository activity. Re-enable them on the Actions tab.

## Roadmap

- **v2, Stages tab:** add `<a href="#stages" data-tab="stages">` and `<main class="wrap" data-view="stages">` in `index.html`. `showTab()` handles the switching. Put its data in its own `data/stages.json`.
- **Later, Seed Tracker tab:** same pattern, using the same `bc-en.yaml`. It needs ordered pools with cat IDs and every rarity, which `gacha.json` leaves out, so write a separate file from the updater.
