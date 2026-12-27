/* The Seed Tracker page. The maths is in seed-engine.js and seed-seeker-worker.js.
 * Uses these from app.js: $, el, state, normalize, sectionOf, extraPhase, extraOn, formatMoment,
 * dateRange, makeBadges, makeRate, makeDates, reducedMotion.
 * app.js uses these from here: trackBanner, wishlistBadge.
 * cat-stats.js uses these from here: button, makeCombo, findOnBanners. */
"use strict";

const TRACKER_KEY = "bc-tracker";
const RARITIES = { 2: "rare", 3: "super", 4: "uber", 5: "legend" };
const SECTION_TITLES = { active: "Ongoing", upcoming: "Upcoming", permanent: "Always Available", ended: "Recently Ended" };
const MAX_SEED = 4294967295;
const MIN_ROLLS = 7;
const MAX_ROLLS = 10;
const HISTORY_LIMIT = 100;
const SCHEDULE_ROLLS = 30; // how far ahead the wishlist badge on schedule cards looks
const TOAST_MS = 8000;
const MARKS = { uber: "●", exclusive: "✦", legend: "◆" }; // small sign on the right of a special cat

/* ===== What is remembered =====
 * Everything in `tracker` is saved in the browser. `last` is the cat rolled just before slot 1
 * (0 = not known); it decides whether 1A is a duplicate. `history` holds { seed, last, bannerId, profile }.
 * `profiles` are the saved seeds, { id, name, seed, last }. `profile` is the id of the one in use
 * ("" = none); it follows along as you roll. */
const tracker = {
  seed: 0, last: 0, bannerId: "", slots: 100, simulate: false, mode: "tracks",
  history: [], wishlist: [], profiles: [], profile: "",
  depth: 100, findGuaranteed: true, findSimulate: false, findEnded: false,
  ...loadTracker(),
};
/* Only for this visit. */
const seek = { bannerId: "", rolls: Array(MAX_ROLLS).fill(0), combos: [], workers: [], timer: 0, found: null };
const find = { catId: 0, rarity: "" };
let extraSlots = 0; // more rows than chosen, when "View on Track" points further down
let toastTimer = 0;

function loadTracker() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRACKER_KEY)) || {};
    const isId = (n) => Number.isInteger(n) && n >= 0;
    const isPoint = (p) => isId(p?.seed) && p.seed <= MAX_SEED && isId(p?.last);
    const valid = {
      seed: () => isPoint(saved), last: () => isPoint(saved),
      bannerId: (v) => typeof v === "string",
      slots: (v) => [50, 100, 200].includes(v),
      depth: (v) => [100, 200, 300].includes(v),
      mode: (v) => ["tracks", "seek", "find"].includes(v),
      history: (v) => Array.isArray(v) && v.every(isPoint),
      wishlist: (v) => Array.isArray(v) && v.every(isId),
      profiles: (v) => Array.isArray(v) && v.every((p) => isPoint(p) && typeof p.id === "string" && typeof p.name === "string"),
      profile: (v) => typeof v === "string",
    };
    for (const key of ["simulate", "findGuaranteed", "findSimulate", "findEnded"]) valid[key] = (v) => typeof v === "boolean";
    return Object.fromEntries(Object.entries(saved).filter(([key, value]) => valid[key]?.(value)));
  } catch {
    return {};
  }
}
const activeProfile = () => tracker.profiles.find((p) => p.id === tracker.profile);

function saveTracker() {
  const profile = activeProfile();
  if (profile && tracker.seed) Object.assign(profile, { seed: tracker.seed, last: tracker.last });
  try { localStorage.setItem(TRACKER_KEY, JSON.stringify(tracker)); } catch { /* private mode */ }
}

/* ===== Small helpers ===== */
const bannerById = (id) => state.banners.find((b) => b.id === id);
const catName = (id) => state.cats[id]?.name ?? "N/A";
const isWished = (id) => tracker.wishlist.includes(id);

/** CSS class for a cat's color. Fest and other limited cats get their own. */
function colorOf(catId) {
  const cat = state.cats[catId];
  return !cat ? "none" : cat.exclusive ? "exclusive" : RARITIES[cat.rarity];
}

function button(className, text, onClick) {
  const node = el("button", className, text);
  node.type = "button";
  if (onClick) node.addEventListener("click", onClick);
  return node;
}

function rarityBadge(catId) {
  const rarity = RARITIES[state.cats[catId].rarity];
  return el("span", `rarity ${rarity}`, rarity);
}

/** The banner as it can be rolled now: Guaranteed only counts on the days it is on. */
function rollable(banner, simulate = false) {
  const now = Date.now();
  return {
    ...banner,
    guaranteed: extraOn(banner, "guaranteed", now) || (simulate && !banner.permanent),
    step_up: extraOn(banner, "step_up", now),
  };
}

const findCat = (catId, banners, slots) =>
  SeedEngine.findCatAcrossBanners(catId, tracker.seed, banners, state.cats, { slots, lastCatId: tracker.last });

/** The label of the exact cell an appearance is about, such as "4A", "4AR" or "4AG". */
const cellLabel = (hit) => hit.from + ({ guaranteed: "G", stepUp: "S" }[hit.type] ?? "");
const drawName = (type) => (type === "stepUp" ? "Step-Up" : "11-draw");

/** Fill a banner dropdown, grouped by section in the given order. */
function fillBanners(select, order, chosen) {
  const now = Date.now();
  select.replaceChildren(...order.flatMap((section) => {
    const banners = state.banners.filter((b) => sectionOf(b, now) === section);
    if (!banners.length) return [];
    const group = el("optgroup");
    group.label = SECTION_TITLES[section];
    group.append(...banners.map((b) => {
      const option = el("option", "", b.permanent ? b.name : `${b.name} (${dateRange(b)})`);
      option.value = b.id;
      return option;
    }));
    return [group];
  }));
  if ([...select.options].some((o) => o.value === chosen)) select.value = chosen;
  return select.value;
}

/**
 * A search box that suggests cats. `getIds` returns the cats to choose from and `onPick` gets the
 * cat's id (0 when the box is emptied), and whether it was chosen from the list rather than by
 * clicking away. With `keep` the picked name stays in the box. The last three say how to name, label
 * and search a cat; Cat Stats changes them, because it has more cats than the banners do.
 */
let comboCount = 0;
function makeCombo(box, {
  label, placeholder, getIds, onPick, keep = true,
  nameOf = catName, badgeOf = rarityBadge, matches = (id, query) => normalize(nameOf(id)).includes(query),
}) {
  const input = el("input");
  const list = el("ul");
  list.id = `combo-${++comboCount}`;
  list.hidden = true;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", label);
  Object.assign(input, { type: "text", placeholder, autocomplete: "off", spellcheck: false });
  for (const [name, value] of Object.entries({
    role: "combobox", "aria-label": label, "aria-autocomplete": "list", "aria-controls": list.id, "aria-expanded": false,
  })) input.setAttribute(name, value);
  box.append(input, list);
  let picked = 0;
  let active = -1;

  const options = () => [...list.querySelectorAll('[role="option"]')];
  const setActive = (index) => {
    const all = options();
    active = all.length ? (index + all.length) % all.length : -1;
    all.forEach((o, i) => o.setAttribute("aria-selected", i === active));
    if (active < 0) return input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-activedescendant", all[active].id);
    all[active].scrollIntoView({ block: "nearest" });
  };
  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", false);
    input.removeAttribute("aria-activedescendant");
  };
  const pick = (id, chosen) => {
    picked = keep ? id : 0;
    input.value = keep && id ? nameOf(id) : "";
    close();
    onPick(id, chosen);
  };
  const open = (showAll) => {
    const query = showAll ? "" : normalize(input.value.trim());
    const ids = getIds().filter((id) => matches(id, query));
    list.replaceChildren(...ids.map((id) => {
      const option = el("li");
      option.id = `${list.id}-${id}`;
      option.dataset.cat = id;
      option.setAttribute("role", "option");
      option.append(el("span", "", `${isWished(id) ? "★ " : ""}${nameOf(id)}`), badgeOf(id));
      return option;
    }));
    if (!ids.length) list.append(el("li", "nothing", "No cat with that name here."));
    list.hidden = false;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded", true);
    setActive(query && ids.length ? 0 : -1);
  };

  input.addEventListener("focus", () => { input.select(); open(true); });
  input.addEventListener("click", () => { if (list.hidden) open(true); });
  input.addEventListener("input", () => open(false));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) open(true);
      setActive(active < 0 && e.key === "ArrowUp" ? -1 : active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter" && !list.hidden) {
      e.preventDefault(); // choose the cat, do not send the form
      const option = options()[active];
      if (option) pick(Number(option.dataset.cat), true);
    } else if (e.key === "Escape") {
      close();
    }
  });
  list.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the box; taps send this too
  list.addEventListener("click", (e) => {
    const option = e.target.closest("[data-cat]");
    if (option) pick(Number(option.dataset.cat), true);
  });
  box.addEventListener("focusout", (e) => {
    if (box.contains(e.relatedTarget)) return;
    close();
    // Accept a full name typed by hand. Anything else goes back to the last cat picked.
    const text = normalize(input.value.trim());
    const typed = text && getIds().find((id) => normalize(nameOf(id)) === text);
    if (!text && picked) pick(0);
    else if (typed && typed !== picked) pick(typed);
    else input.value = picked ? nameOf(picked) : "";
  });
  list.tabIndex = -1; // so that touching the list counts as staying inside the box

  return { input, set: (id) => { picked = id; input.value = id ? nameOf(id) : ""; } };
}

/* ===== Moving along the track ===== */

/** Move to another seed, remembering where we were for Undo. `profile` is the saved seed it belongs to. */
function goTo(seed, last, profile = tracker.profile) {
  const before = { seed: tracker.seed, last: tracker.last, bannerId: tracker.bannerId, profile: tracker.profile };
  tracker.history = [...tracker.history, before].slice(-HISTORY_LIMIT);
  Object.assign(tracker, { seed, last, profile });
  extraSlots = 0;
  renderTracker();
}

function undo() {
  const before = tracker.history.pop();
  if (!before) return;
  tracker.seed = before.seed;
  tracker.last = before.last;
  tracker.profile = before.profile ?? "";
  if (bannerById(before.bannerId)) tracker.bannerId = before.bannerId;
  extraSlots = 0;
  hideToast();
  renderTracker();
}

function showToast(text) {
  $("#toast").replaceChildren(el("span", "", text), button("btn small", "Undo", undo));
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  const expire = () => {
    // Do not take the button away while someone is on it.
    if ($("#toast").matches(":hover, :focus-within")) toastTimer = setTimeout(expire, 1000);
    else hideToast();
  };
  toastTimer = setTimeout(expire, TOAST_MS);
}
function hideToast() {
  clearTimeout(toastTimer);
  $("#toast").hidden = true;
}

function readSeed() {
  const text = $("#seed").value.trim();
  const seed = Number(text);
  const valid = text === "" || (/^\d+$/.test(text) && seed >= 1 && seed <= MAX_SEED);
  $("#seed-error").textContent = valid ? "" : `A seed is a whole number from 1 to ${MAX_SEED}.`;
  // A typed seed is a new one, so it must not overwrite the saved seed in use.
  if (valid && seed !== tracker.seed) goTo(seed, 0, "");
}

/* ===== Track A / B ===== */

/** One cat in the table. `tag` is the small line above the name. */
function makeRoll(roll, banner, { tag = "", bonus = "", impossible = false } = {}) {
  const color = colorOf(roll.catId);
  const wished = isWished(roll.catId);
  // Fill in the special cats you roll yourself. On capsules every cat is an Uber, so only exclusives.
  const special = !bonus && (color === "exclusive" || color === "legend" || (color === "uber" && !banner.permanent));
  const chip = button(`cat ${color}${special ? " solid" : ""}${wished ? " starred" : ""}${impossible ? " skipped" : ""}`);
  chip.dataset.label = roll.label;
  chip.disabled = impossible;
  if (tag) chip.append(el("span", "cat-tag", tag));
  chip.append(el("span", "cat-name", roll.name));
  const jumps = bonus || roll.next.track !== roll.track;
  if (MARKS[color] || jumps) {
    const side = el("span", "cat-side");
    if (MARKS[color]) {
      const mark = el("span", "cat-mark", MARKS[color]);
      mark.setAttribute("aria-hidden", "true");
      side.append(mark);
    }
    if (jumps) {
      side.append(el("span", "cat-to", `→ ${roll.next.label}`));
      chip.dataset.to = roll.next.label; // for the hover path
    }
    chip.append(side);
  }
  chip.title = impossible ? "Cannot happen after your last cat" : `Roll this. You land on ${roll.next.label}`;
  chip.addEventListener("click", () => {
    const from = `${roll.slot}${roll.track}`;
    goTo(roll.nextSeed, roll.nextLastCatId);
    showToast(`${bonus ? `${bonus} from ${from}` : `Rolled ${from}`}: ${roll.name}`);
    if ($("#track").getBoundingClientRect().top < 0) $("#track").scrollIntoView();
  });
  // The stats button sits on top of the cat's right edge. It is a neighbor, not inside: a button
  // cannot hold another button, and this way it can never roll the cat.
  const cell = el("div", "roll-cell");
  cell.append(chip);
  if (state.cats[roll.catId]) {
    const info = button("cat-info", "", (e) => { e.stopPropagation(); CatPages.peek(roll.catId); });
    info.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13V8M8 13V3M13 13V6"/></svg>';
    info.title = `${roll.name}: quick stats`;
    info.setAttribute("aria-label", `Stats of ${roll.name}`);
    cell.append(info);
  }
  return cell;
}

function makeHalf(cell, banner, multi) {
  const half = el("div", "track-half");
  // A possible duplicate is one card split in two: the Rare, then what it turns into.
  const stack = el("div", cell.reroll ? "stack dup" : "stack");
  half.append(el("span", "slot", cell.label), stack);
  // On 1A the cat before is known, so a duplicate there is certain and the plain cat is impossible.
  const certain = cell.label === "1A" && cell.reroll && cell.catId === tracker.last;
  const add = (roll, options) => {
    const pair = el("div", "pair");
    pair.append(makeRoll(roll, banner, options));
    if (multi) {
      const bonus = el("div", "bonus");
      for (const type of ["guaranteed", "stepUp"]) {
        if (!options.impossible && roll[type]) bonus.append(makeRoll(roll[type], banner, { bonus: drawName(type), tag: `${drawName(type)}${options.tag ? " after duplicate" : ""}` }));
      }
      pair.append(bonus);
    }
    stack.append(pair);
  };
  add(cell, { impossible: Boolean(certain) });
  if (cell.reroll) add(cell.reroll, { tag: certain ? "Duplicate, becomes" : "If duplicate" });
  return half;
}

/** The "Track A | Track B" titles, above the table and in the pinned bar. */
function makeHead(extra) {
  const head = el("div", "track-row head-row");
  for (const name of ["Track A", "Track B"]) {
    const pair = el("div", "pair track-head");
    pair.append(el("span", "label", name));
    if (extra) pair.append(el("span", "label", extra));
    head.append(pair);
  }
  return head;
}

/* ===== Next hits ===== */

/** Chips that jump to the first cat of each kind in the rows on screen. */
function renderNextHits(track) {
  const nav = $("#next-hits");
  if (!track) return nav.replaceChildren();
  const cells = track.a.flatMap((a, i) => [a, track.b[i]]); // 1A, 1B, 2A, 2B...
  const possible = cells.filter((c) => !(c.label === "1A" && c.reroll && c.catId === tracker.last));
  const switcher = cells.find((c) => c.reroll && c.reroll.next.track !== c.track);
  const hits = [
    ["exclusive", "Fest", possible.find((c) => colorOf(c.catId) === "exclusive")],
    ["uber", "Uber", possible.find((c) => c.rarity === "uber" && c.catId > 0)],
    ["legend", "Legend", possible.find((c) => c.rarity === "legend" && c.catId > 0)],
    ["switch", "Switch", switcher, switcher?.reroll.label],
    ["wish", "Wishlist", possible.find((c) => isWished(c.catId))],
  ];
  nav.replaceChildren(...hits.filter(([, , cell]) => cell).map(([kind, name, cell, target = cell.label]) => {
    const chip = button(`hit ${kind}`, `Next ${name}: `, () => highlightCell(target));
    chip.append(el("strong", "", cell.label));
    chip.title = kind === "switch" ? `${cell.name} can be a duplicate here` : cell.name;
    return chip;
  }));
}

/* ===== Hover path: from a cell that jumps to the cell where you land ===== */
function clearTrace() {
  for (const node of document.querySelectorAll(".trace-from, .trace-to")) node.classList.remove("trace-from", "trace-to");
  $("#track .trace-line")?.remove();
}

function trace(from) {
  clearTrace();
  const to = $(`#track [data-label="${from.dataset.to}"]`);
  if (!to) return; // it lands below the last row shown
  from.classList.add("trace-from");
  to.classList.add("trace-to");
  const holder = $("#track").getBoundingClientRect();
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const rightward = b.left > a.left + 1;
  const leftward = b.left < a.left - 1;
  const x1 = (rightward ? a.right : leftward ? a.left : a.left + 14) - holder.left;
  const x2 = (rightward ? b.left : leftward ? b.right : b.left + 14) - holder.left;
  const y1 = a.top + a.height / 2 - holder.top;
  const y2 = b.top + b.height / 2 - holder.top;
  const bend = (x2 - x1) / 2;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "trace-line");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`);
  svg.append(path);
  $("#track").append(svg);
}

function setupTrace() {
  const holder = $("#track");
  const enter = (e) => {
    const chip = e.target.closest("[data-to]");
    if (chip) trace(chip);
  };
  const leave = (e) => {
    const chip = e.target.closest("[data-to]");
    if (chip && !chip.contains(e.relatedTarget)) clearTrace();
  };
  holder.addEventListener("pointerover", enter);
  holder.addEventListener("pointerout", leave);
  holder.addEventListener("focusin", enter);
  holder.addEventListener("focusout", leave);
}

/* ===== Pinned bar ===== */
function updateMiniBar() {
  const form = $("#track-form").getBoundingClientRect();
  const table = $("#track").getBoundingClientRect();
  const head = $("#track .head-row");
  // On phones the menu is pinned above, and the bar waits until it can cover the table's own titles.
  const phone = matchMedia("(max-width: 768px)").matches;
  const passed = !phone || head?.getBoundingClientRect().top <= $(".site-tabs").getBoundingClientRect().bottom;
  $("#minibar").hidden = !(form.height && form.bottom < 0 && table.bottom > 140 && head && passed);
}

/* ===== Seed box: copy, and saved seeds ===== */
let copiedTimer = 0;
async function copySeed() {
  if (!tracker.seed) return;
  let done = true;
  try {
    await navigator.clipboard.writeText(String(tracker.seed));
  } catch { // older browsers, or no permission
    $("#seed").select();
    done = document.execCommand("copy");
  }
  $("#seed-copied").textContent = done ? "Copied!" : "Could not copy";
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => { $("#seed-copied").textContent = ""; }, 1800);
}

let renaming = ""; // id of the saved seed being renamed
let deleting = ""; // id of the saved seed waiting for a second tap on Delete

function showProfiles(open) {
  renaming = deleting = "";
  $("#profiles").hidden = !open;
  $("#profiles-toggle").setAttribute("aria-expanded", open);
  if (open) renderProfiles();
}

/** A text box with a button, where Enter does not send the seed form. */
function nameForm(value, label, action, onSave) {
  const row = el("div", "name-form");
  const input = el("input");
  Object.assign(input, { type: "text", value, maxLength: 30, placeholder: "Name, e.g. Main", autocomplete: "off" });
  input.setAttribute("aria-label", label);
  const save = () => { if (input.value.trim()) onSave(input.value.trim()); else input.focus(); };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); save(); }
  });
  row.append(input, button("btn small primary", action, save));
  return row;
}

/** Redraw the popover after a change. Focus goes back into it, so the keyboard is not lost. */
function changedProfiles() {
  renaming = deleting = "";
  saveTracker();
  renderProfileButton();
  renderProfiles();
  $("#profiles button")?.focus();
}

function renderProfileButton() {
  $("#profiles-toggle").textContent = `${activeProfile()?.name ?? "Saved Seeds"} ▾`;
}

function renderProfiles() {
  const box = $("#profiles");
  const rows = tracker.profiles.map((p) => {
    const item = el("li", p.id === tracker.profile ? "current" : "");
    if (p.id === renaming) {
      item.append(nameForm(p.name, `New name for ${p.name}`, "Save", (name) => { p.name = name; changedProfiles(); }));
      return item;
    }
    const use = button("profile-use", "", () => {
      showProfiles(false);
      goTo(p.seed, p.last, p.id);
      showToast(`Switched to ${p.name}`);
    });
    use.append(el("strong", "", p.name), el("span", "", p.seed));
    use.setAttribute("aria-current", p.id === tracker.profile);
    const rename = button("btn small", "Rename", () => {
      renaming = p.id;
      deleting = "";
      renderProfiles();
      $("#profiles li input").focus();
    });
    const remove = button("btn small", p.id === deleting ? "Sure?" : "Delete", () => {
      if (deleting !== p.id) {
        deleting = p.id;
        renderProfiles();
        return $("#profiles .confirm").focus();
      }
      tracker.profiles = tracker.profiles.filter((other) => other !== p);
      if (tracker.profile === p.id) tracker.profile = "";
      changedProfiles();
    });
    rename.setAttribute("aria-label", `Rename ${p.name}`);
    remove.setAttribute("aria-label", p.id === deleting ? `Really delete ${p.name}` : `Delete ${p.name}`);
    if (p.id === deleting) remove.classList.add("confirm");
    item.append(use, rename, remove);
    return item;
  });
  const list = el("ul");
  list.append(...rows);
  const parts = [el("p", "label", "Saved seeds"), rows.length ? list : el("p", "muted", "None yet.")];
  if (tracker.seed) {
    parts.push(nameForm("", "Name for the current seed", "Save current", (name) => {
      // The same name again updates that saved seed.
      let profile = tracker.profiles.find((p) => normalize(p.name) === normalize(name));
      if (!profile) {
        profile = { id: `p${Date.now().toString(36)}`, name };
        tracker.profiles.push(profile);
      }
      Object.assign(profile, { name, seed: tracker.seed, last: tracker.last });
      tracker.profile = profile.id;
      changedProfiles();
    }));
    parts.push(el("p", "muted", "The seed in use updates as you roll."));
  } else {
    parts.push(el("p", "muted", "Enter a seed above to save it."));
  }
  box.replaceChildren(...parts);
}

function setupSeedBox() {
  $("#seed-copy").addEventListener("click", copySeed);
  $("#profiles-toggle").addEventListener("click", () => showProfiles($("#profiles").hidden));
  // composedPath, because a tap inside the popover may redraw it before this runs.
  document.addEventListener("click", (e) => {
    const inside = e.composedPath().some((node) => node.id === "profiles" || node.id === "profiles-toggle");
    if (!inside && !$("#profiles").hidden) showProfiles(false);
  });
  $(".seed-field").addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || $("#profiles").hidden) return;
    showProfiles(false);
    $("#profiles-toggle").focus();
  });
}

/** What to say about Guaranteed on the chosen banner. */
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
  return `No Guaranteed draw on this banner.${tracker.simulate ? " Showing what it would give." : ""}`;
}

function renderTracks() {
  const banner = bannerById(tracker.bannerId);
  const rolling = rollable(banner, tracker.simulate);
  const slots = Math.max(tracker.slots, extraSlots);
  const track = SeedEngine.generateTrack(tracker.seed, rolling, state.cats, { slots, lastCatId: tracker.last });
  const multi = rolling.guaranteed || rolling.step_up;

  if (document.activeElement !== $("#seed") || tracker.seed) $("#seed").value = tracker.seed || "";
  $("#seed-error").textContent = "";
  $("#simulate").setAttribute("aria-pressed", tracker.simulate);
  $("#simulate").disabled = banner.permanent;
  $("#banner-note").textContent = bannerNote(banner);
  $("#last-cat").textContent = tracker.last ? catName(tracker.last) : "Not known";
  $("#last-reset").hidden = !tracker.last;
  $("#undo").disabled = !tracker.history.length;
  $("#color-key").hidden = !track;
  $("#seed-copy").disabled = !tracker.seed;
  $("#mini-seed").textContent = tracker.seed || "";
  $("#mini-undo").disabled = !tracker.history.length;
  $("#mini-head").replaceChildren();
  renderNextHits(track);
  renderWishlist(track ? rolling : null, slots);

  const holder = $("#track");
  holder.classList.toggle("multi", multi);
  if (!track) {
    const empty = el("div", "panel empty-state");
    empty.append(...(tracker.seed ? [el("p", "", "The source has no full cat list for this banner yet.")] : [
      el("h2", "", "Enter your seed to begin"),
      el("p", "muted", "Don't know it? Enter the last cats you rolled and it can be worked out."),
      button("btn primary", "Find My Seed", () => setMode("seek")),
    ]));
    return holder.replaceChildren(empty);
  }
  const extra = rolling.guaranteed ? (rolling.step_up ? "Guaranteed / Step-Up" : "Guaranteed") : "Step-Up";
  const head = makeHead(multi && extra);
  $("#mini-head").classList.toggle("multi", multi);
  $("#mini-head").replaceChildren(makeHead(multi && extra));
  holder.replaceChildren(head, ...track.a.map((a, i) => {
    const row = el("div", "track-row");
    row.append(makeHalf(a, banner, multi), makeHalf(track.b[i], banner, multi));
    return row;
  }));
}

/** Scroll to one cell of the table and mark it. */
function highlightCell(label) {
  const chip = $(`#track [data-label="${label}"]`);
  if (!chip) return;
  $("#track .found")?.classList.remove("found");
  void chip.offsetWidth; // lets the pulse start again on the same cell
  chip.classList.add("found");
  setTimeout(() => chip.classList.remove("found"), 2600);
  chip.scrollIntoView({ block: "center", behavior: reducedMotion.matches ? "auto" : "smooth" });
  chip.focus({ preventScroll: true });
}

/** Open the table at an appearance found by findCatAcrossBanners. */
function viewOnTrack(bannerId, hit) {
  const banner = bannerById(bannerId);
  tracker.bannerId = bannerId;
  if (hit.type === "guaranteed" && !rollable(banner).guaranteed) tracker.simulate = true;
  extraSlots = parseInt(hit.from, 10);
  setMode("tracks");
  highlightCell(cellLabel(hit));
}

/** "Track this banner" on a schedule card. The link itself opens the tab. */
function trackBanner(id) {
  tracker.bannerId = id;
  extraSlots = 0;
  setMode("tracks");
}

/* ===== Wishlist ===== */
const canWish = (id) => state.cats[id]?.rarity >= 4;

function setWish(id, wished) {
  tracker.wishlist = tracker.wishlist.filter((other) => other !== id);
  if (wished) tracker.wishlist.push(id);
  renderTracker();
}

/** The soonest appearance of each wishlist cat on a banner, soonest first. */
function wishlistHits(banner, slots) {
  if (!tracker.seed) return [];
  return tracker.wishlist.flatMap((catId) => findCat(catId, [banner], slots).map(({ soonest }) => ({ ...soonest, catId })))
    .filter((hit) => hit.rolls <= slots)
    .sort((a, b) => a.rolls - b.rolls);
}

/** "★ Kasli the Bane at 14A" for a schedule card, or null. */
function wishlistBadge(banner) {
  if (sectionOf(banner, Date.now()) === "ended") return null;
  const [first, ...more] = wishlistHits(rollable(banner), SCHEDULE_ROLLS);
  if (!first) return null;
  const how = first.type === "guaranteed" || first.type === "stepUp" ? ` (${drawName(first.type)})` : "";
  return el("span", "badge wish", `★ ${catName(first.catId)} at ${first.from}${how}${more.length ? ` +${more.length}` : ""}`);
}

function renderWishlist(banner, slots) {
  const known = tracker.wishlist.filter((id) => state.cats[id]); // others are not on any banner now
  $("#wish-count").textContent = known.length;
  $("#wish-list").replaceChildren(...known.map((id) => {
    const chip = button(`cat ${colorOf(id)}`, `${catName(id)} ✕`, () => setWish(id, false));
    chip.setAttribute("aria-label", `Remove ${catName(id)} from the wishlist`);
    return chip;
  }));
  const strip = $("#wish-hits");
  strip.hidden = !banner || !known.length;
  if (strip.hidden) return;
  const hits = wishlistHits(banner, slots);
  strip.replaceChildren(el("span", "label", "Next wishlist hits"), ...(hits.length ? hits.map((hit) => {
    const chip = makeSlotPill(hit, () => highlightCell(cellLabel(hit)));
    chip.prepend(`★ ${catName(hit.catId)} · `);
    return chip;
  }) : [el("span", "muted", `None in the next ${slots} rolls on this banner.`)]));
}

/** A pill such as "14A" or "Guaranteed: 11-draw from 4A → 14B". */
function makeSlotPill(hit, onClick) {
  const text = hit.type === "guaranteed" ? `Guaranteed: 11-draw from ${hit.from} → ${hit.to}`
    : hit.type === "stepUp" ? `Guaranteed: Step-Up from ${hit.from} → ${hit.to}`
    : hit.type === "reroll" ? `${hit.from.replace("R", "")} if duplicate`
    : hit.from;
  const pill = button(`slot-pill${hit.direct ? "" : " indirect"}`, text, onClick);
  pill.title = hit.direct ? "You can get here using only this banner" : "You need to switch track first, for example with a duplicate on another banner";
  return pill;
}

/* ===== Find My Seed ===== */
function setupSeek() {
  for (let i = 0; i < MAX_ROLLS; i++) {
    const item = el("li");
    const head = el("span", "roll-head");
    head.append(el("span", "label", `Roll ${i + 1}${i < MIN_ROLLS ? "" : " (optional)"}`), el("span"));
    const box = el("div", "combo");
    item.append(head, box);
    $("#seek-rolls").append(item);
    seek.combos.push(makeCombo(box, {
      label: `Roll ${i + 1}`,
      placeholder: "Cat name",
      getIds: () => {
        const { pools } = bannerById(seek.bannerId);
        return [...new Set([...pools.rare, ...pools.super, ...pools.uber, ...pools.legend])];
      },
      onPick: (id, chosen) => {
        seek.rolls[i] = id;
        clearMatches();
        renderSeek();
        if (chosen && i + 1 < MAX_ROLLS && !seek.rolls[i + 1]) seek.combos[i + 1].input.focus();
      },
    }));
  }
  $("#seek-banner").addEventListener("change", (e) => { seek.bannerId = e.target.value; clearRolls(); });
  $("#seek-clear").addEventListener("click", clearRolls);
  $("#seek-cancel").addEventListener("click", () => { stopSeek(); renderSeek(); });
  $("#seek-bonus").addEventListener("change", () => { if (seek.found) renderMatches(); });
  $("#seek-form").addEventListener("submit", (e) => { e.preventDefault(); startSeek(); });
}

function clearMatches() {
  seek.found = null;
  $("#seek-results").replaceChildren();
  $("#seek-error").textContent = "";
}
function clearRolls() {
  stopSeek();
  seek.rolls.fill(0);
  for (const combo of seek.combos) combo.set(0);
  clearMatches();
  renderSeek();
}

function renderSeek() {
  const searching = seek.workers.length > 0;
  document.querySelectorAll("#seek-rolls > li").forEach((item, i) => {
    const id = seek.rolls[i];
    $(".roll-head", item).lastChild.replaceWith(id ? rarityBadge(id) : el("span"));
    seek.combos[i].input.disabled = searching;
  });
  $("#seek-banner").disabled = $("#seek-clear").disabled = searching;
  $("#seek-start").disabled = searching || seek.rolls.filter(Boolean).length < MIN_ROLLS;
  $("#seek-cancel").hidden = $("#seek-progress").hidden = !searching;
}

function stopSeek() {
  for (const worker of seek.workers) worker.terminate();
  seek.workers = [];
  clearInterval(seek.timer);
}

function startSeek() {
  const rolls = seek.rolls.filter(Boolean);
  const gap = seek.rolls.indexOf(0);
  if (rolls.length < MIN_ROLLS || seek.workers.length) return;
  clearMatches();
  if (gap >= 0 && gap < rolls.length) {
    $("#seek-error").textContent = `Roll ${gap + 1} is empty. Fill the rolls in without gaps.`;
    return;
  }
  const { rates, pools } = bannerById(seek.bannerId);
  const parts = Math.min(navigator.hardwareConcurrency || 4, 8);
  const shares = Array(parts).fill(0);
  const matches = [];
  const started = performance.now();
  const seconds = () => `${((performance.now() - started) / 1000).toFixed(1)}s`;
  let left = parts;

  const showProgress = () => {
    const share = shares.reduce((a, b) => a + b) / parts;
    const percent = Math.floor(share * 100);
    $(".meter span").style.transform = `scaleX(${share})`;
    $(".meter").setAttribute("aria-valuenow", percent);
    $("#seek-percent").textContent = `${percent}%`;
  };
  const finish = () => { stopSeek(); renderSeek(); };
  const fail = (message) => { finish(); $("#seek-error").textContent = message; };

  for (let part = 0; part < parts; part++) {
    const worker = new Worker("seed-seeker-worker.js");
    worker.onerror = () => fail("The search could not run. Refresh the page and try again.");
    worker.onmessage = ({ data }) => {
      if (data.type === "error") return fail(data.message);
      if (data.type === "progress") {
        shares[part] = data.scanned / data.total;
        showProgress();
      }
      if (data.type === "done") {
        shares[part] = 1;
        matches.push(...data.matches);
        if (--left) return showProgress();
        finish();
        // Like godfat's finder, trust "the first cat was a duplicate" least.
        matches.sort((a, b) => Boolean(a.startLastCatId) - Boolean(b.startLastCatId) || a.startSeed - b.startSeed);
        seek.found = { matches, bannerId: seek.bannerId, time: seconds(), full: rolls.length === MAX_ROLLS };
        renderMatches();
      }
    };
    seek.workers.push(worker);
    worker.postMessage({ rates, pools, rolls, part, parts });
  }
  showProgress();
  $("#seek-time").textContent = seconds();
  seek.timer = setInterval(() => { $("#seek-time").textContent = seconds(); }, 100);
  renderSeek();
}

/** The next few cats on a banner, rolled one at a time. */
function nextRolls(seed, last, banner, count) {
  const cats = [];
  while (cats.length < count) {
    const cell = SeedEngine.generateTrack(seed, banner, state.cats, { slots: 1, lastCatId: last }).a[0];
    const roll = cell.catId === last && cell.reroll ? cell.reroll : cell;
    cats.push(roll.catId);
    seed = roll.nextSeed;
    last = roll.nextLastCatId;
  }
  return cats;
}

function renderMatches() {
  const { matches, bannerId, time, full } = seek.found;
  const banner = bannerById(bannerId);
  const bonus = $("#seek-bonus").checked;
  const count = matches.length;
  const title = el("h2", "", count === 1 ? "Found your seed" : count ? `${count} seeds fit` : "No seed found");
  const intro = el("p", "muted", count === 1 ? `Searched every seed in ${time}.`
    : count ? `Searched every seed in ${time}. Compare the next rolls below${full ? "" : ", or add another roll and search again"}.`
    : "Check the banner, the order, and that no roll is missing or belongs to another banner.");

  $("#seek-results").replaceChildren(title, intro, ...matches.map((match) => {
    // A guaranteed Uber uses up one more number, and can never cause a duplicate Rare.
    const seed = bonus ? SeedEngine.advanceSeed(match.currentSeed) : match.currentSeed;
    const last = bonus ? 0 : match.lastCatId;
    const card = el("article", "panel match");
    const seeds = el("div", "seed-pair");
    for (const [name, value] of [["Starting seed", match.startSeed], ["Current seed", seed]]) {
      const part = el("p");
      part.append(el("span", "label", name), el("strong", "", value));
      seeds.append(part);
    }
    const next = el("div");
    const chips = el("div", "chips");
    chips.append(...nextRolls(seed, last, banner, 3).map((id) => el("span", `cat ${colorOf(id)}`, catName(id))));
    next.append(el("p", "label", "Your next 3 rolls on this banner"), chips);
    card.append(seeds);
    if (match.startLastCatId) {
      card.append(el("p", "muted", `Only right if you rolled ${catName(match.startLastCatId)} just before Roll 1.`));
    }
    card.append(next, button("btn primary", "Use This Seed", () => {
      goTo(seed, last, "");
      tracker.bannerId = bannerId;
      setMode("tracks");
      showToast(`Now using seed ${seed}`);
      $(".tracker .dock").scrollIntoView();
    }));
    return card;
  }));
}

/* ===== Find a Cat ===== */
const SHOW_HITS = 5;
const STATUS = {
  active: ["live", "ONGOING"], upcoming: ["soon", "UPCOMING"], permanent: ["always", "ALWAYS AVAILABLE"], ended: ["done", "ENDED"],
};
let findCombo;

function setupFind() {
  findCombo = makeCombo($("#find-combo"), {
    label: "Cat to find",
    placeholder: "Search any cat",
    getIds: () => Object.keys(state.cats).map(Number)
      .filter((id) => !find.rarity || RARITIES[state.cats[id].rarity] === find.rarity)
      .sort((a, b) => state.cats[b].rarity - state.cats[a].rarity || catName(a).localeCompare(catName(b))),
    onPick: (id) => { find.catId = id; renderFind(); },
  });
  for (const pill of document.querySelectorAll("[data-rarity]")) {
    pill.addEventListener("click", () => { find.rarity = pill.dataset.rarity; renderFind(); });
  }
  $("#find-depth").addEventListener("change", (e) => { tracker.depth = Number(e.target.value); renderTracker(); });
  for (const [id, key] of [["guaranteed", "findGuaranteed"], ["simulate", "findSimulate"], ["ended", "findEnded"]]) {
    $(`#find-${id}`).addEventListener("change", (e) => { tracker[key] = e.target.checked; renderTracker(); });
  }
}

/** "Find on Banners" on a cat's stat sheet: open Find a Cat with that cat filled in. */
function findOnBanners(catId) {
  Object.assign(find, { catId, rarity: "" });
  findCombo.set(catId);
  setMode("find");
  location.hash = "#tracker";
}

function makeFindCard(banner, hits) {
  const section = sectionOf(banner, Date.now());
  const card = el("article", "panel find-card");
  const head = el("div", "card-head");
  head.append(el("h3", "card-name", banner.name), el("span", `status-pill ${STATUS[section][0]}`, STATUS[section][1]));
  const rate = makeRate(banner);
  if (rate) head.append(rate);
  head.append(makeBadges(banner));
  card.append(head, makeDates(banner));
  if (hits) {
    const pills = el("div", "chips");
    pills.append(...hits.slice(0, SHOW_HITS).map((hit) => makeSlotPill(hit, () => viewOnTrack(banner.id, hit))));
    if (hits.length > SHOW_HITS) pills.append(el("span", "muted", `+${hits.length - SHOW_HITS} more`));
    card.append(pills, button("btn", "View on Track →", () => viewOnTrack(banner.id, hits[0])));
  }
  return card;
}

function renderFind() {
  $("#find-depth").value = tracker.depth;
  $("#find-guaranteed").checked = tracker.findGuaranteed;
  $("#find-simulate").checked = tracker.findSimulate && tracker.findGuaranteed;
  $("#find-simulate").disabled = !tracker.findGuaranteed;
  $("#find-ended").checked = tracker.findEnded;
  for (const pill of document.querySelectorAll("[data-rarity]")) pill.setAttribute("aria-pressed", pill.dataset.rarity === find.rarity);

  const box = $("#find-results");
  const { catId } = find;
  if (!catId) {
    return box.replaceChildren(el("p", "muted center", "Pick a cat to see every banner that has it."));
  }
  const now = Date.now();
  const banners = state.banners.filter((b) => sectionOf(b, now) && (tracker.findEnded || sectionOf(b, now) !== "ended"));
  const holders = SeedEngine.findCatAcrossBanners(catId, null, banners, state.cats).map((f) => f.banner);

  const head = el("div", "find-head");
  head.append(el("h2", "", catName(catId)), rarityBadge(catId));
  if (canWish(catId)) {
    const star = button("btn small", isWished(catId) ? "★ On Wishlist" : "☆ Add to Wishlist", () => setWish(catId, !isWished(catId)));
    star.setAttribute("aria-pressed", isWished(catId));
    head.append(star);
  }
  const parts = [head];
  const grid = el("div", "find-grid");
  if (!holders.length) {
    parts.push(el("p", "muted", `Not on any ${tracker.findEnded ? "" : "current or upcoming "}banner right now.`));
  } else if (!tracker.seed) {
    const ask = el("p", "muted", "These banners have it. Add your seed to see the exact roll. ");
    parts.push(ask, button("btn primary", "Find My Seed", () => setMode("seek")), grid);
    grid.append(...holders.map((b) => makeFindCard(b)));
  } else {
    const rolling = holders.map((b) => {
      const ready = rollable(b, tracker.findSimulate);
      return tracker.findGuaranteed ? ready : { ...ready, guaranteed: false, step_up: false };
    });
    const found = findCat(catId, rolling, tracker.depth);
    const missing = holders.filter((b) => !found.some((f) => f.banner.id === b.id));
    if (found.length) parts.push(el("p", "muted", "Soonest first. A dashed slot needs a track switch before you can reach it."), grid);
    grid.append(...found.map((f) => makeFindCard(bannerById(f.banner.id), f.appearances)));
    if (missing.length) {
      parts.push(el("p", "muted", `${found.length ? "Also on" : "On"} ${missing.map((b) => b.name).join(", ")}, but not in your next ${tracker.depth} rolls.`));
    }
  }
  box.replaceChildren(...parts);
}

/* ===== Page ===== */
function setMode(mode) {
  tracker.mode = mode;
  // Most people rolled on the banner they were just looking at.
  if (mode === "seek" && !seek.rolls.some(Boolean)) $("#seek-banner").value = seek.bannerId = tracker.bannerId;
  hideToast();
  renderTracker();
}

function renderTracker() {
  if (!state.banners.length) return;
  for (const tab of document.querySelectorAll("[data-mode]")) tab.setAttribute("aria-current", tab.dataset.mode === tracker.mode);
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== tracker.mode;
  tracker.bannerId = fillBanners($("#track-banner"), ["active", "upcoming", "permanent", "ended"], tracker.bannerId);
  $("#slots").value = tracker.slots;
  if (tracker.mode === "tracks") renderTracks();
  if (tracker.mode === "seek") renderSeek();
  if (tracker.mode === "find") renderFind();
  saveTracker();
  renderProfileButton();
  updateMiniBar();
}

function setupTracker() {
  $("#color-key").append(...[["rare", "Rare"], ["super", "Super Rare"], ["uber", "Uber Rare"], ["legend", "Legend Rare"], ["exclusive", "Fest / limited exclusive"]].map(([color, text]) => {
    const item = el("li");
    item.append(el("span", color), text);
    return item;
  }));
  for (const tab of document.querySelectorAll("[data-mode]")) tab.addEventListener("click", () => setMode(tab.dataset.mode));
  $("#track-form").addEventListener("submit", (e) => { e.preventDefault(); readSeed(); });
  $("#seed").addEventListener("change", readSeed);
  $("#track-banner").addEventListener("change", (e) => { tracker.bannerId = e.target.value; extraSlots = 0; renderTracker(); });
  $("#slots").addEventListener("change", (e) => { tracker.slots = Number(e.target.value); extraSlots = 0; renderTracker(); });
  $("#simulate").addEventListener("click", () => { tracker.simulate = !tracker.simulate; renderTracker(); });
  $("#last-reset").addEventListener("click", () => goTo(tracker.seed, 0));
  $("#undo").addEventListener("click", undo);
  $("#mini-undo").addEventListener("click", undo);
  addEventListener("scroll", updateMiniBar, { passive: true });
  addEventListener("resize", () => { clearTrace(); updateMiniBar(); });
  addEventListener("hashchange", () => { showProfiles(false); updateMiniBar(); });
  setupTrace();
  setupSeedBox();
  makeCombo($("#wish-combo"), {
    label: "Add an Uber to the wishlist",
    placeholder: "Add an Uber",
    keep: false,
    getIds: () => Object.keys(state.cats).map(Number).filter((id) => canWish(id) && !isWished(id))
      .sort((a, b) => catName(a).localeCompare(catName(b))),
    onPick: (id) => { if (id) setWish(id, true); },
  });
  setupSeek();
  setupFind();

  // Sent by app.js once the data is here, and again whenever a banner starts or ends.
  document.addEventListener("banners-changed", () => {
    $("#tracker-note").textContent = "";
    const before = seek.bannerId;
    seek.bannerId = fillBanners($("#seek-banner"), ["active", "ended", "upcoming", "permanent"], before || tracker.bannerId);
    if (before && before !== seek.bannerId) clearRolls(); // that banner is gone, and its cats with it
    renderTracker();
  });
}
setupTracker();
