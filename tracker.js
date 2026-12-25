/* The Seed Tracker page. The maths is in seed-engine.js and seed-seeker-worker.js.
 * Loaded after app.js, and uses its helpers: $, el, state, normalize, sectionOf, extraOn,
 * extraPhase, formatMoment, dateRange. */
"use strict";

const TRACKER_KEY = "bc-tracker";
const RARITIES = { 2: "rare", 3: "super", 4: "uber", 5: "legend" };
const RARITY_TITLES = { rare: "Rare", super: "Super Rare", uber: "Uber Rare", legend: "Legend Rare" };
const GROUP_TITLES = { active: "Ongoing", upcoming: "Upcoming", permanent: "Always Available", ended: "Recently Ended" };
const MAX_SEED = 4294967295;
const MIN_ROLLS = 7;
const MAX_ROLLS = 10;
const HISTORY_LIMIT = 50;

/* What is remembered between visits. `last` is the cat rolled just before slot 1 (0 = not known).
 * `history` holds earlier { seed, last } pairs for Undo. */
const tracker = {
  seed: 0, last: 0, bannerId: "", slots: 100, simulate: false, mode: "tracks", history: [],
  ...loadTracker(),
  message: "", rolls: [], catId: 0,
};
let workers = [];

function loadTracker() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRACKER_KEY)) || {};
    const isSeed = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_SEED;
    const point = (p) => isSeed(p?.seed) && Number.isInteger(p?.last);
    return {
      ...(point(saved) ? { seed: saved.seed, last: saved.last } : {}),
      ...(typeof saved.bannerId === "string" ? { bannerId: saved.bannerId } : {}),
      ...([100, 200, 300].includes(saved.slots) ? { slots: saved.slots } : {}),
      ...(["tracks", "find", "seek"].includes(saved.mode) ? { mode: saved.mode } : {}),
      simulate: saved.simulate === true,
      history: Array.isArray(saved.history) ? saved.history.filter(point) : [],
    };
  } catch {
    return {};
  }
}
function saveTracker() {
  const { seed, last, bannerId, slots, simulate, mode, history } = tracker;
  try {
    localStorage.setItem(TRACKER_KEY, JSON.stringify({ seed, last, bannerId, slots, simulate, mode, history }));
  } catch { /* private mode */ }
}

const currentBanner = () => state.banners.find((b) => b.id === tracker.bannerId);
const catName = (id) => state.cats[id]?.name ?? "N/A";

/** The banner as it can be rolled today: Guaranteed only counts once its days have begun. */
function rollable(banner) {
  const now = Date.now();
  return {
    ...banner,
    guaranteed: extraOn(banner, "guaranteed", now) || (tracker.simulate && !banner.permanent),
    step_up: extraOn(banner, "step_up", now),
  };
}

/** Move to another seed, remembering this one for Undo. */
function goTo(seed, last, message) {
  if (tracker.seed) tracker.history = [...tracker.history, { seed: tracker.seed, last: tracker.last }].slice(-HISTORY_LIMIT);
  Object.assign(tracker, { seed, last, message });
  $("#tracker-seed").value = seed || "";
  $("#seed-error").textContent = "";
  renderTracker();
}

/* ===== Colors, following godfat's site ===== */

/** The CSS class for a cat. `score` (0 to 9999) is the number that decided its rarity, if known. */
function colorOf(catId, banner, score) {
  const cat = state.cats[catId];
  if (!cat) return "none";
  if (cat.exclusive) return "exclusive";
  const rarity = RARITIES[cat.rarity];
  // Fests raise the good odds. These scores give a lower rarity on a normal banner.
  const normalFrom = { super: 6970, uber: 9470, legend: 9970 }[rarity];
  const boosted = score !== undefined && !banner.permanent && score < normalFrom;
  return boosted ? `${rarity}-fest` : rarity;
}

function renderColorKey() {
  const banner = currentBanner();
  const { rates } = banner;
  const fest = !banner.permanent && rates.rare < 6900 && tracker.mode === "tracks";
  const items = [["rare", "Rare"], ["super", "Super Rare"], ["uber", "Uber Rare"], ["legend", "Legend Rare"], ["exclusive", "Exclusive"]];
  if (fest) items.push(["super-fest", "Super, from Fest odds"], ["uber-fest", "Uber, from Fest odds"]);
  $("#color-key").replaceChildren(...items.map(([color, text]) => {
    const item = el("li");
    item.append(el("span", `dot-key ${color}`), text);
    return item;
  }));
}

/* ===== Tracks ===== */

/** One cat on the track. Tapping it rolls up to and including that cat. */
function makeRoll(roll, banner, { tag = "", score, muted = false } = {}) {
  const color = colorOf(roll.catId, banner, score);
  // Fill in the special cats you roll yourself. On capsules every cat is an Uber, so only exclusives.
  const special = color === "exclusive" || (/uber|legend/.test(color) && !banner.permanent);
  const chip = el("button", `cat ${color}${special && score !== undefined ? " solid" : ""}${muted ? " skipped" : ""}`);
  chip.type = "button";
  chip.dataset.label = roll.label;
  if (tag) chip.append(el("span", "cat-tag", tag));
  chip.append(el("span", "cat-name", roll.name));
  const switches = roll.next.track !== roll.track;
  if (switches) chip.append(el("span", "cat-to", `→ ${roll.next.label}`));
  chip.disabled = muted; // it cannot happen
  chip.title = muted ? "Cannot happen after the last cat" : `Roll to here. You land on ${roll.next.label}`;
  chip.addEventListener("click", () => {
    goTo(roll.nextSeed, roll.nextLastCatId, `Rolled ${roll.label}: ${roll.name}. Slot 1A is your next roll.`);
    const box = $("#tracker-form");
    if (box.getBoundingClientRect().bottom < 0) $(".modes").scrollIntoView();
  });
  return chip;
}

function makeCell(cell, banner) {
  const box = el("div", "cell");
  box.id = `cell-${cell.slot}${cell.track}`;
  const score = cell.raritySeed % 10000;
  // On 1A we know the cat before, so we know the plain result cannot happen.
  const certain = Boolean(cell.reroll) && cell.label === "1A" && cell.catId === tracker.last;
  const add = (roll, options) => {
    box.append(makeRoll(roll, banner, options));
    if (options.muted) return;
    if (roll.guaranteed) box.append(makeRoll(roll.guaranteed, banner, { tag: options.tag ? "11-draw after duplicate" : "11-draw" }));
    if (roll.stepUp) box.append(makeRoll(roll.stepUp, banner, { tag: options.tag ? "Step-Up after duplicate" : "Step-Up" }));
  };
  add(cell, { score, muted: certain });
  if (cell.reroll) add(cell.reroll, { score, tag: certain ? "Duplicate, becomes" : "If duplicate" });
  return box;
}

function renderTracks() {
  const banner = currentBanner();
  const holder = $("#track");
  $("#track-undo").disabled = !tracker.history.length;
  const track = tracker.seed && SeedEngine.generateTrack(tracker.seed, rollable(banner), state.cats,
    { slots: tracker.slots, lastCatId: tracker.last });
  $("#track-status").textContent = !track ? ""
    : tracker.message || `Tap a cat to roll to it.${tracker.last ? ` Last cat: ${catName(tracker.last)}.` : ""}`;
  if (!track) {
    const empty = el("div", "panel empty-state");
    if (tracker.seed) {
      empty.append(el("p", "", "The source has no full cat list for this banner yet."));
    } else {
      const button = el("button", "btn primary", "Find My Seed");
      button.type = "button";
      button.addEventListener("click", () => setMode("seek"));
      empty.append(el("p", "", "Enter your seed above to see your rolls. Don't know it yet?"), button);
    }
    return holder.replaceChildren(empty);
  }
  const head = el("div", "track-row track-head");
  head.append(el("span"), el("span", "label", "Track A"), el("span", "label", "Track B"));
  holder.replaceChildren(head, ...track.a.map((a, i) => {
    const row = el("div", "track-row");
    row.append(el("span", "slot-no", a.slot), makeCell(a, banner), makeCell(track.b[i], banner));
    return row;
  }));
}

/** Show one cell on a banner's track, such as "14B" or "14BR". */
function showCell(bannerId, label) {
  tracker.bannerId = bannerId;
  tracker.message = "";
  setMode("tracks");
  const cell = document.getElementById(`cell-${label.replace("R", "")}`);
  if (!cell) return;
  cell.scrollIntoView({ block: "center" });
  const chip = cell.querySelector(`[data-label="${label}"]`);
  chip.focus({ preventScroll: true });
  chip.classList.add("found");
}

/* ===== Find a Cat ===== */
function makePick(catId, onPick) {
  const chip = el("button", `cat ${colorOf(catId)}`, catName(catId));
  chip.type = "button";
  chip.addEventListener("click", () => onPick(catId));
  return chip;
}

function renderCatSearch() {
  const query = normalize($("#cat-search").value.trim());
  const ids = Object.keys(state.cats).map(Number);
  const matches = query
    ? ids.filter((id) => normalize(catName(id)).includes(query))
    : ids.filter((id) => state.cats[id].exclusive);
  $("#cat-hint").textContent = query
    ? (matches.length ? "" : "No cat with that name is on any banner here.")
    : "Search for a cat, or pick an exclusive:";
  // Best cats first, and few enough to look over.
  matches.sort((a, b) => state.cats[b].rarity - state.cats[a].rarity || a - b);
  $("#cat-options").replaceChildren(...matches.slice(0, query ? 24 : 40).map((id) => {
    const chip = makePick(id, (catId) => {
      tracker.catId = catId;
      renderCatSearch();
      $("#cat-results").scrollIntoView({ block: "nearest" });
    });
    chip.setAttribute("aria-pressed", id === tracker.catId);
    return chip;
  }));
  renderCatResults();
}

const APPEARANCE_NAMES = { normal: "Roll", reroll: "After a duplicate", guaranteed: "11-draw from", stepUp: "Step-Up from" };
const SHOW_APPEARANCES = 6;

function renderCatResults() {
  const box = $("#cat-results");
  if (!tracker.catId) return box.replaceChildren();
  const banners = state.banners.filter((b) => sectionOf(b, Date.now()) !== "ended").map(rollable);
  const options = { slots: tracker.slots, lastCatId: tracker.last };
  const holders = SeedEngine.findCatAcrossBanners(tracker.catId, null, banners, state.cats);
  const found = tracker.seed ? SeedEngine.findCatAcrossBanners(tracker.catId, tracker.seed, banners, state.cats, options) : [];
  const missing = holders.filter((h) => !found.some((f) => f.banner.id === h.banner.id));

  const title = el("h2", "", catName(tracker.catId));
  const intro = el("p", "muted", !holders.length ? "Not on any current or upcoming banner."
    : !tracker.seed ? "On these banners. Enter your seed to see exactly when."
    : "Soonest first. A dashed outline means you must change track on another banner first.");
  const cards = [...found, ...missing].map(({ banner, appearances }) => {
    const card = el("article", "panel result");
    const head = el("div", "result-head");
    head.append(el("h3", "", banner.name), makeBadges(currentById(banner.id)));
    card.append(head, el("p", "muted", banner.permanent ? "Always available" : dateRange(banner)));
    if (appearances.length) {
      const list = el("div", "chips");
      const addAll = (items) => list.append(...items.map((item) => {
        const chip = el("button", `hit-chip${item.direct ? "" : " indirect"}`);
        chip.type = "button";
        chip.append(el("span", "cat-tag", APPEARANCE_NAMES[item.type]), el("strong", "", item.from), ` → ${item.to}`);
        chip.title = item.direct ? "Reachable on this banner alone" : "Needs a track change on another banner first";
        chip.addEventListener("click", () => showCell(banner.id, item.from));
        return chip;
      }));
      addAll(appearances.slice(0, SHOW_APPEARANCES));
      const rest = appearances.slice(SHOW_APPEARANCES);
      if (rest.length) {
        const more = el("button", "hit-chip", `+${rest.length} more`);
        more.type = "button";
        more.addEventListener("click", () => { more.remove(); addAll(rest); });
        list.append(more);
      }
      card.append(list);
    } else if (tracker.seed) {
      card.append(el("p", "", `Not in your next ${tracker.slots} rolls.`));
    }
    return card;
  });
  box.replaceChildren(title, intro, ...cards);
}
const currentById = (id) => state.banners.find((b) => b.id === id);

/* ===== Find My Seed ===== */
function renderSeek() {
  const banner = currentBanner();
  const searching = workers.length > 0;
  $("#seek-rolls").replaceChildren(...Array.from({ length: MAX_ROLLS }, (_, i) => {
    const id = tracker.rolls[i];
    return el("li", id ? `cat ${colorOf(id)}` : "cat blank", id ? catName(id) : i < MIN_ROLLS ? "" : "optional");
  }));
  $("#seek-start").textContent = searching ? "Cancel" : "Find My Seed";
  $("#seek-start").disabled = !searching && tracker.rolls.length < MIN_ROLLS;
  $("#seek-back").disabled = $("#seek-clear").disabled = searching || !tracker.rolls.length;
  $("#seek-progress").hidden = !searching;

  const query = normalize($("#seek-search").value.trim());
  const groups = Object.entries(banner.pools).map(([rarity, pool]) => {
    const ids = [...new Set(pool)].filter((id) => normalize(catName(id)).includes(query));
    if (!ids.length) return null;
    const group = el("div", "pool");
    const chips = el("div", "chips");
    chips.append(...ids.map((id) => {
      const chip = makePick(id, (catId) => {
        tracker.rolls.push(catId);
        $("#seek-result").replaceChildren();
        renderSeek();
      });
      chip.disabled = searching || tracker.rolls.length >= MAX_ROLLS;
      return chip;
    }));
    group.append(el("h3", "label", RARITY_TITLES[rarity]), chips);
    return group;
  });
  // Redrawing would lose the keyboard position, so put it back.
  const focused = document.activeElement?.closest("#seek-pool") && document.activeElement.textContent;
  $("#seek-pool").replaceChildren(...groups.filter(Boolean));
  if (focused) [...document.querySelectorAll("#seek-pool .cat")].find((c) => c.textContent === focused)?.focus({ preventScroll: true });
}

function stopSeek() {
  for (const worker of workers) worker.terminate();
  workers = [];
}

function resetSeek() {
  stopSeek();
  tracker.rolls = [];
  $("#seek-result").replaceChildren();
}

function startSeek() {
  const { rates, pools } = currentBanner();
  const rolls = [...tracker.rolls];
  const parts = Math.min(4, Math.max(1, navigator.hardwareConcurrency || 2));
  const shares = Array(parts).fill(0);
  const matches = [];
  let left = parts;
  const fail = (message) => {
    stopSeek();
    renderSeek();
    $("#seek-result").replaceChildren(el("p", "error", message));
  };
  $("#seek-result").replaceChildren(el("p", "muted", "Checking about 4.3 billion seeds. This can take up to a minute on a phone."));
  $("#seek-progress").value = 0;
  for (let part = 0; part < parts; part++) {
    const worker = new Worker("seed-seeker-worker.js");
    worker.onerror = () => fail("The search could not run. Refresh the page and try again.");
    worker.onmessage = ({ data }) => {
      if (data.type === "error") return fail(data.message);
      if (data.type === "progress") {
        shares[part] = data.scanned / data.total;
        $("#seek-progress").value = shares.reduce((a, b) => a + b) / parts;
      }
      if (data.type === "done") {
        matches.push(...data.matches);
        if (--left) return;
        stopSeek();
        renderSeek();
        showMatches(matches);
      }
    };
    workers.push(worker);
    worker.postMessage({ rates, pools, rolls, part, parts });
  }
  renderSeek();
}

function showMatches(all) {
  // Like godfat's finder: only believe "the first cat was a duplicate" when nothing simpler fits.
  const simple = all.filter((m) => !m.startLastCatId);
  const matches = simple.length ? simple : all;
  const bonus = $("#seek-bonus").checked;
  const box = $("#seek-result");
  if (!matches.length) {
    return box.replaceChildren(el("p", "error", "No seed gives those cats. Check the banner, the order, and that no roll is missing."));
  }
  box.replaceChildren(el("p", "", matches.length === 1 ? "Found your seed!"
    : `${matches.length} seeds fit${tracker.rolls.length < MAX_ROLLS ? ". Add another roll to narrow it down" : ""}.`),
    ...matches.slice(0, 5).map((match) => {
      // A guaranteed Uber uses up one more number, and can never cause a duplicate Rare.
      const seed = bonus ? SeedEngine.advanceSeed(match.currentSeed) : match.currentSeed;
      const button = el("button", "btn primary", `Use Seed ${seed}`);
      button.type = "button";
      button.addEventListener("click", () => {
        setMode("tracks");
        goTo(seed, bonus ? 0 : match.lastCatId, "Seed set. Slot 1A is your next roll.");
      });
      return button;
    }));
}

/* ===== Page ===== */
function setMode(mode) {
  tracker.mode = mode;
  renderTracker();
}

function renderBannerOptions() {
  const now = Date.now();
  const groups = Object.entries(GROUP_TITLES).map(([section, title]) => {
    const banners = state.banners.filter((b) => sectionOf(b, now) === section);
    if (!banners.length) return null;
    const group = el("optgroup");
    group.label = title;
    group.append(...banners.map((b) => {
      const option = el("option", "", b.permanent ? b.name : `${b.name} (${dateRange(b)})`);
      option.value = b.id;
      return option;
    }));
    return group;
  });
  $("#tracker-banner").replaceChildren(...groups.filter(Boolean));
}

/** What to say under the form about Guaranteed on the chosen banner. */
function bannerNote(banner) {
  const now = Date.now();
  for (const [kind, name] of [["guaranteed", "Guaranteed 11-draw"], ["step_up", "Step-Up"]]) {
    const phase = extraPhase(banner, kind, now);
    const until = banner[`${kind}_until`];
    if (phase === "later") return `${name} starts ${formatMoment(banner[`${kind}_from`])}.`;
    if (phase === "over") return `${name} ended ${formatMoment(until)}.`;
    if (phase === "on") {
      const when = now < banner.start ? "is on from day one" : now < banner.end ? "is on now" : "was on";
      return `${name} ${when}${until < banner.end ? `, until ${formatMoment(until)}` : ""}.`;
    }
  }
  if (banner.permanent) return "";
  return `No Guaranteed draw on this banner.${tracker.simulate ? " Showing what it would give if there were one." : ""}`;
}

function renderTracker() {
  if (!state.banners.length) return;
  if (!$(`#tracker-banner option[value="${CSS.escape(tracker.bannerId)}"]`)) {
    tracker.bannerId = $("#tracker-banner option")?.value ?? "";
    resetSeek(); // the cats picked belonged to the old banner
  }
  const banner = currentBanner();
  if (!banner) return;
  $("#tracker-banner").value = tracker.bannerId;
  $("#tracker-simulate").setAttribute("aria-pressed", tracker.simulate);
  $("#tracker-simulate").disabled = banner.permanent && tracker.mode !== "find";
  $("#tracker-note").textContent = bannerNote(banner);
  for (const button of document.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", button.dataset.mode === tracker.mode);
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== tracker.mode;
  renderColorKey();
  if (tracker.mode === "tracks") renderTracks();
  if (tracker.mode === "find") renderCatSearch();
  if (tracker.mode === "seek") renderSeek();
  saveTracker();
}

function readSeed() {
  const text = $("#tracker-seed").value.trim();
  const seed = Number(text);
  const valid = text === "" || (/^\d+$/.test(text) && seed >= 1 && seed <= MAX_SEED);
  $("#seed-error").textContent = valid ? "" : `A seed is a whole number from 1 to ${MAX_SEED}.`;
  if (valid && seed !== tracker.seed) goTo(seed, 0, "");
}

function setupTracker() {
  $("#tracker-seed").value = tracker.seed || "";
  $("#tracker-slots").value = tracker.slots;
  $("#tracker-form").addEventListener("submit", (e) => { e.preventDefault(); readSeed(); });
  $("#tracker-seed").addEventListener("change", readSeed);
  $("#tracker-banner").addEventListener("change", (e) => {
    tracker.bannerId = e.target.value;
    tracker.message = "";
    resetSeek();
    renderTracker();
  });
  $("#tracker-slots").addEventListener("change", (e) => { tracker.slots = Number(e.target.value); renderTracker(); });
  $("#tracker-simulate").addEventListener("click", () => { tracker.simulate = !tracker.simulate; renderTracker(); });
  for (const button of document.querySelectorAll("[data-mode]")) button.addEventListener("click", () => setMode(button.dataset.mode));
  $("#track-undo").addEventListener("click", () => {
    Object.assign(tracker, tracker.history.at(-1), { history: tracker.history.slice(0, -1), message: "Went back one step." });
    $("#tracker-seed").value = tracker.seed || "";
    renderTracker();
  });
  $("#cat-search").addEventListener("input", renderCatSearch);
  $("#seek-search").addEventListener("input", renderSeek);
  $("#seek-start").addEventListener("click", () => {
    if (!workers.length) return startSeek();
    stopSeek();
    $("#seek-result").replaceChildren();
    renderSeek();
  });
  $("#seek-back").addEventListener("click", () => { tracker.rolls.pop(); $("#seek-result").replaceChildren(); renderSeek(); });
  $("#seek-clear").addEventListener("click", () => { resetSeek(); renderSeek(); });

  const refresh = () => { renderBannerOptions(); renderTracker(); };
  document.addEventListener("banners-changed", refresh);
  if (state.banners.length) refresh(); // the data arrived before this file did
}
setupTracker();
