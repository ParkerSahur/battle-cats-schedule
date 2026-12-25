"use strict";

const $ = (selector, root = document) => root.querySelector(selector);

/** Create an element. Text goes in as text, never as HTML. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* ===== Theme ===== */
const THEME_KEY = "bc-theme";
const PRESETS = {
  "Default Black-Blue": { "bg-start": "#040711", "bg-end": "#0c2454", accent: "#4da3ff" },
  "Midnight Gold": { "bg-start": "#050b16", "bg-end": "#0f2340", accent: "#e3b04b" },
  "Midnight Purple": { "bg-start": "#08040f", "bg-end": "#2b1458", accent: "#c094ff" },
  "Deep Forest": { "bg-start": "#020a07", "bg-end": "#0b3b2a", accent: "#45e6a5" },
  "Ember": { "bg-start": "#0e0503", "bg-end": "#4a1a0c", accent: "#ff9552" },
};
const DEFAULT_THEME = PRESETS["Default Black-Blue"];

/** Relative luminance of #rrggbb: 0 is black, 1 is white. */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const readableOn = (light) => (light > 0.18 ? "#05070e" : "#eef3fb");

function loadTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(THEME_KEY)) || {};
    const valid = Object.entries(saved).filter(([k, v]) => k in DEFAULT_THEME && /^#[0-9a-f]{6}$/i.test(v));
    return { ...DEFAULT_THEME, ...Object.fromEntries(valid) };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

function applyTheme(theme) {
  const root = document.documentElement.style;
  for (const [name, value] of Object.entries(theme)) {
    root.setProperty(`--${name}`, value);
    $(`[data-color="${name}"]`).value = value;
  }
  root.setProperty("--text", readableOn((luminance(theme["bg-start"]) + luminance(theme["bg-end"])) / 2));
  root.setProperty("--on-accent", readableOn(luminance(theme.accent)));
  document.documentElement.classList.toggle("light-page", root.getPropertyValue("--text") === "#05070e");
  $('meta[name="theme-color"]').content = theme["bg-start"];
}

function setupTheme() {
  let theme = loadTheme();
  applyTheme(theme);
  const change = (next) => {
    theme = { ...next };
    applyTheme(theme);
    try { localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch { /* private mode */ }
  };

  const panel = $("#theme-panel");
  $("#open-theme").addEventListener("click", () => panel.showModal());
  $("#close-theme").addEventListener("click", () => panel.close());
  panel.addEventListener("click", (e) => { // a tap outside the panel closes it
    if (e.target !== panel) return;
    const box = panel.getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) panel.close();
  });
  for (const input of panel.querySelectorAll("[data-color]")) {
    input.addEventListener("input", () => change({ ...theme, [input.dataset.color]: input.value }));
  }
  for (const [name, colors] of Object.entries(PRESETS)) {
    const button = el("button", "btn");
    button.type = "button";
    const swatch = el("span", "swatch");
    swatch.style.background = colors["bg-end"];
    swatch.style.borderColor = colors.accent;
    button.append(swatch, name);
    button.addEventListener("click", () => change(colors));
    $("#presets").append(button);
  }
  $("#reset-theme").addEventListener("click", () => { change(DEFAULT_THEME); chooseBackdrop(BACKDROPS[0]); });
}

/* ===== Background ===== */
const BACKDROP_KEY = "bc-backdrop";
/* Still pictures in images/stages. `sky` is the color of a picture's top edge, to fill above it. */
const STAGES = [
  ["cloud-tops", "Cloud Tops", "#075ad2"], ["grassland", "Grassland", "#1e2a9a"], ["desert", "Desert", "#4695df"],
  ["ice-cavern", "Ice Cavern", "#000001"], ["sunken-sea", "Sunken Sea", "#46cdf1"], ["ruined-city", "Ruined City", "#bd7633"],
  ["moon", "Moon", "#040d2a"], ["graveyard", "Graveyard", "#1a3d38"], ["forest", "Forest", "#9ecceb"],
  ["misty-woods", "Misty Woods", "#ffffff"],
].map(([id, name, sky]) => ({ choice: `stage-${id}`, name, sky, url: `images/stages/${id}.webp`,
  ratio: id === "cloud-tops" ? 1198 / 511 : 722 / 240 })); // width over height of the picture
// The first is the default.
const BACKDROPS = ["cosmos", "editorial", "starfield", "minimal", "painted", ...STAGES.map((s) => s.choice)];

/** Which layers each style shows is decided in style.css. */
function applyBackdrop(style) {
  const root = document.documentElement;
  const stage = STAGES.find((s) => s.choice === style);
  root.dataset.backdrop = stage ? "stage" : style; // the stages share one look
  if (stage) {
    $(".stage").style.backgroundColor = stage.sky;
    $(".stage i").style.backgroundImage = `url("${stage.url}")`;
  }
  requestMotion();
  for (const button of document.querySelectorAll("[data-backdrop-choice]")) {
    button.setAttribute("aria-pressed", button.dataset.backdropChoice === style);
  }
}

function chooseBackdrop(style) {
  applyBackdrop(style);
  try { localStorage.setItem(BACKDROP_KEY, style); } catch { /* private mode */ }
}

/** Stars are box-shadows of three tiny dots, so twinkling costs almost nothing. */
function makeStars() {
  let seed = 41; // the same sky on every visit
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const group of document.querySelectorAll(".stars i")) {
    group.style.boxShadow = Array.from({ length: 18 }, () => {
      const x = (random() * 100).toFixed(1);
      const y = random() ** 1.7 * 80; // more of them near the top
      const strength = Math.round((35 + random() * 60) * (1 - y / 110)); // fading downward
      const spread = random() > 0.85 ? 0.5 : 0;
      return `${x}vw ${y.toFixed(1)}vh 0 ${spread}px color-mix(in srgb, var(--text) ${strength}%, transparent)`;
    }).join();
  }
}

/** The faint clock face behind each page title. */
function makeDials() {
  const ring = (r, more = "") => `<circle cx="300" cy="300" r="${r}" ${more}/>`;
  // With pathLength 360, a dash pattern is measured in degrees, which makes even ticks.
  const ticks = (r, width, dash, gap) => ring(r, `class="ticks" pathLength="360" stroke-width="${width}" stroke-dasharray="${dash} ${gap}"`);
  const cardinals = [0, 90, 180, 270].map((turn) => `<path transform="rotate(${turn} 300 300)" d="M300 4l5 12-5 12-5-12z"/>`).join("");
  const svg = (className, body) => `<svg class="${className}" viewBox="0 0 600 600">${body}</svg>`;
  const face = svg("dial-face",
    ring(236) + ring(228) + ring(168) + ring(104, 'stroke-dasharray="2 6"') +
    ticks(220, 10, 0.25, 5.75) + ticks(218, 16, 0.4, 29.6) +
    '<path d="M300 64v40M300 496v40M64 300h40M496 300h40"/>');
  const turning = svg("dial-ring", ring(286) + ring(262) + ticks(278, 8, 0.2, 1.8) + ticks(276, 14, 0.35, 9.65) + cardinals);
  for (const hero of document.querySelectorAll(".hero")) {
    const dial = el("div", "dial");
    dial.setAttribute("aria-hidden", "true");
    dial.innerHTML = face + turning; // fixed markup from above, no data in it
    hero.append(dial);
  }
}

/* ----- Movement: the background answers to scrolling ----- */
let motionFrame = 0;
function requestMotion() {
  if (!motionFrame) motionFrame = requestAnimationFrame(moveBackdrop);
}

/** Place every layer for the current scroll position. Far things move less than near ones.
 *  Only `translate`, `rotate` and `scale` change, which is cheap, and the CSS drift still applies. */
function moveBackdrop(time) {
  motionFrame = 0;
  const still = reducedMotion.matches;
  const y = still ? 0 : scrollY;
  const near = Math.min(y, 1600); // the glows and stars stop before they leave the screen
  const shift = (selector, x, down) => { $(selector).style.translate = `${x.toFixed(1)}px ${down.toFixed(1)}px`; };
  shift(".hero-glow", 0, -near * 0.22);
  shift(".upper", -near * 0.12, near * 0.14);
  shift(".lower", near * 0.14, -near * 0.2);
  document.querySelectorAll(".stars i").forEach((group, i) => { group.style.translate = `0 ${(-near * [0.05, 0.11, 0.2][i]).toFixed(1)}px`; });
  shift(".dot-grid", 0, -((y * 0.3) % 32)); // the grid repeats every 32px, so this never runs out
  for (const face of document.querySelectorAll(".dial-face")) face.style.rotate = `${(y * -0.06).toFixed(2)}deg`;
  for (const ring of document.querySelectorAll(".dial-ring")) ring.style.rotate = `${(y * 0.1).toFixed(2)}deg`;

  // A stage picture pans sideways, like the camera moving across a battle. It also drifts slowly.
  const stage = STAGES.find((s) => `url("${s.url}")` === $(".stage i").style.backgroundImage);
  if (document.documentElement.dataset.backdrop !== "stage" || !stage) return;
  const picture = $(".stage i");
  const tile = picture.offsetHeight * stage.ratio;
  picture.style.right = `${-Math.ceil(tile)}px`; // one extra copy to slide into view
  const travel = still ? 0 : y * 0.6 + time / 90;
  picture.style.translate = `${(-(travel % tile)).toFixed(1)}px 0`;
  if (!still && !document.hidden) requestMotion(); // keep drifting
}

/** A button with a small picture for each stage. The pictures load when the panel is opened. */
function makeStagePicker() {
  for (const stage of STAGES) {
    const button = el("button", "stage-choice");
    button.type = "button";
    button.dataset.backdropChoice = stage.choice;
    const picture = el("img");
    picture.alt = "";
    picture.loading = "lazy";
    picture.src = stage.url;
    button.append(picture, el("span", "", stage.name));
    $("#stage-picker").append(button);
  }
}

function setupBackdrop() {
  makeStagePicker(); // first, so its buttons are wired up and marked below
  addEventListener("scroll", holdBackdrop, { passive: true });
  for (const type of ["scroll", "resize"]) addEventListener(type, requestMotion, { passive: true });
  document.addEventListener("visibilitychange", requestMotion);
  reducedMotion.addEventListener("change", requestMotion);
  makeStars();
  makeDials();
  let saved = null;
  try { saved = localStorage.getItem(BACKDROP_KEY); } catch { /* private mode */ }
  applyBackdrop(BACKDROPS.includes(saved) ? saved : BACKDROPS[0]);
  for (const button of document.querySelectorAll("[data-backdrop-choice]")) {
    button.addEventListener("click", () => chooseBackdrop(button.dataset.backdropChoice));
  }
}

/** Hold the background still while scrolling. The frosted cards re-blur whatever moves behind
 *  them, so this is what keeps scrolling smooth. */
let scrollTimer = 0;
function holdBackdrop() {
  document.documentElement.classList.add("scrolling");
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => document.documentElement.classList.remove("scrolling"), 200);
}

/** Tint the glow behind the title to match the banner in the ticker: warm for Fests and 9%+. */
function tintBackdrop(banner) {
  document.documentElement.dataset.tint = !banner ? "" : banner.fest_type || banner.uber_rate >= 9 ? "warm" : "cool";
}

/* ===== Tabs ===== */
function showTab() {
  const views = [...document.querySelectorAll("[data-view]")];
  const wanted = location.hash.slice(1);
  const current = views.some((v) => v.dataset.view === wanted) ? wanted : views[0].dataset.view;
  for (const view of views) view.hidden = view.dataset.view !== current;
  $(".site-tabs").hidden = views.length < 2; // only worth showing with a second page
  for (const tab of document.querySelectorAll("[data-tab]")) {
    if (tab.dataset.tab === current) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
}

/* ===== Gacha schedule ===== */
const KEEP_ENDED_MS = 3 * 24 * 3600 * 1000;
const FEST_LABELS = { uberfest: "Uberfest", epicfest: "Epicfest", superfest: "Superfest" };

const state = { banners: [], cats: {}, query: "", guaranteedOnly: false, tab: "active", open: new Set() };
const brokenImages = new Set(); // do not retry these every time the list redraws
let ticking = []; // every countdown and progress bar on the cards

/** Banners start at 11:00 AM and end at 10:59 AM, in the visitor's own time zone. */
function rotationTime(date, isEnd) {
  const [y, m, d] = date.split("-").map(Number);
  return isEnd ? new Date(y, m - 1, d, 10, 59) : new Date(y, m - 1, d, 11, 0);
}
const normalize = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").toLowerCase();

function sectionOf(banner, now) {
  if (now < banner.start) return "upcoming";
  if (now >= banner.end) return now - banner.end < KEEP_ENDED_MS ? "ended" : null;
  return banner.permanent ? "permanent" : "active";
}

/** Is Guaranteed or Step-Up "later", "on" or "over"? Null if the banner never has it.
 *  It can run for only part of the banner. `kind` is "guaranteed" or "step_up".
 *  An upcoming banner is judged by its first moment, and an ended one by its last. */
function extraPhase(banner, kind, now) {
  if (!banner[kind]) return null;
  const time = Math.min(Math.max(now, banner.start), banner.end - 1);
  if (time < banner[`${kind}_from`]) return "later";
  return time < banner[`${kind}_until`] ? "on" : "over";
}
const extraOn = (banner, kind, now) => extraPhase(banner, kind, now) === "on";

/** Changes whenever the page needs to redraw a banner. */
const phaseOf = (banner, now) =>
  [sectionOf(banner, now), extraPhase(banner, "guaranteed", now), extraPhase(banner, "step_up", now)].join();

function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  return `${d ? `${d}d ` : ""}${h}h ${m}m ${s % 60}s`;
}

/** Show a countdown. */
function setClock(node, ms) {
  const text = duration(ms);
  if (node.textContent !== text) node.textContent = text;
}

/** How far through its run a banner is, from 0 to 1. */
function progress(banner, now) {
  if (banner.permanent) return 1;
  return Math.min(1, Math.max(0, (now - banner.start) / (banner.end - banner.start)));
}

/** Refresh one { banner, clock, bar } entry. */
function updateTimer({ banner, clock, bar }, now) {
  if (clock) setClock(clock, (now < banner.start ? banner.start : banner.end) - now);
  if (bar) bar.style.transform = `scaleX(${progress(banner, now)})`;
}

const formatDay = (date) => date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const formatTime = (date) => date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const formatMoment = (date) => `${formatDay(date)} · ${formatTime(date)}`;
const dateRange = (banner) => `${formatDay(banner.start)} to ${formatDay(banner.end)}`;

/** "Fri, Dec 18 · 11:00 AM → Fri, Dec 25 · 10:59 AM" */
function makeDates(banner) {
  const line = el("span", "dates");
  if (banner.permanent) {
    line.append(el("span", "", `Since ${formatDay(banner.start)}`), el("span", "", "Always available"));
  } else {
    line.append(el("span", "", formatMoment(banner.start)), el("span", "", formatMoment(banner.end)));
  }
  line.lastChild.prepend(el("span", "to", "→ ")); // the arrow wraps with the end date
  return line;
}

/* Our own pictures: banner name -> file in images/banners.
 * A number is one exact gacha_id, for banners whose cats change every time they run. */
const BANNER_ART = {
  "Air Busters": "air-busters.png",
  "Dragon Emperors": "dragon-emperors.png",
  "Dynamites": "dynamites.png",
  "Easter Carnival": "easter-carnival.png",
  "Elemental Pixies": "elemental-pixies.png",
  "Epicfest": "epicfest.png",
  "Galaxy Gals": "galaxy-gals.png",
  "Gals of Summer": "gals-of-summer.png", // also "Gals of Summer: Sunshine" and similar
  "Girls & Monsters": "girls-and-monsters.png",
  "Iron Legion": "iron-legion.png",
  "Legend Capsule": "legend-capsule.webp",
  "Nekoluga Family": "nekoluga-family.png",
  "Platinum Capsule": "platinum-capsule.png",
  "Red Busters": "red-busters.png",
  "Superfest": "superfest.png",
  "The Almighties": "the-almighties.png",
  "Uberfest": "uberfest.png",
  "Ultra Souls": "ultra-souls.png",
  "Wargods Vajiras": "wargods-vajiras.png",
  "Xmas Gals": "xmas-gals.webp",
  1089: "best-of-the-best-1089.webp",
  1091: "ultra-4-selection-1091.webp",
};

/** The picture for a banner: ours if there is one, otherwise the wiki's (or null). */
function artFor(banner) {
  const file = BANNER_ART[banner.gacha_id] ?? BANNER_ART[banner.name] ?? BANNER_ART[banner.name.split(":")[0]];
  return file ? `images/banners/${file}` : banner.banner_image;
}

/** The in-game banner picture, or null when there is none to show. */
function makeArt(url) {
  if (!url || brokenImages.has(url)) return null;
  const frame = el("span", "art");
  const img = el("img");
  img.alt = ""; // the title next to it already names the banner
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.width = 860;
  img.height = 240;
  img.addEventListener("error", () => {
    brokenImages.add(url);
    frame.classList.add("broken");
  });
  img.src = url; // set last, so the settings above apply to the request
  frame.append(img);
  return frame;
}

/** Colour group for the rate pill and progress bar. */
function tierOf(banner) {
  if (banner.uber_rate >= 95) return "platinum";
  return banner.uber_rate > 5 ? "boosted" : "standard";
}

/** The big "9% UBER" pill, or null when the source gives no rate. */
function makeRate(banner) {
  return banner.uber_rate == null ? null : el("span", `rate ${tierOf(banner)}`, `${banner.uber_rate}% UBER`);
}

function makeBadges(banner) {
  const badges = el("span", "badges");
  const extra = (kind, className, on, later) => {
    const phase = extraPhase(banner, kind, Date.now());
    const until = banner[`${kind}_until`];
    if (phase === "later") badges.append(el("span", `badge ${className} later`, `${later} from ${formatDay(banner[`${kind}_from`])}`));
    if (phase === "on") badges.append(el("span", `badge ${className}`, until < banner.end ? `${later} until ${formatDay(until)}` : on));
    if (phase === "over") badges.append(el("span", "badge over", `${later} ended`));
  };
  extra("guaranteed", "guaranteed", "Guaranteed Uber", "Guaranteed");
  extra("step_up", "step-up", "Step-Up", "Step-Up");
  if (FEST_LABELS[banner.fest_type]) badges.append(el("span", `badge ${banner.fest_type}`, FEST_LABELS[banner.fest_type]));
  return badges;
}

function makeCard(banner, section, hits) {
  const card = el("article", "card");
  card.dataset.id = banner.id;
  const toggle = el("button", "card-toggle");
  toggle.type = "button";
  const art = makeArt(artFor(banner));
  if (art) toggle.append(art);
  const badges = makeBadges(banner);
  if (hits.size) {
    const [first] = hits;
    badges.append(el("span", "badge match", hits.size === 1 ? `Has ${first}` : `Has ${first} +${hits.size - 1} more`));
  }
  const head = el("span", "card-head");
  head.append(el("span", "card-name", banner.name));
  const rate = makeRate(banner);
  if (rate) head.append(rate);
  const wish = wishlistBadge(banner); // from tracker.js
  if (wish) badges.append(wish);
  head.append(badges);
  toggle.append(head, makeDates(banner));
  if (banner.description !== banner.name) toggle.append(el("span", "tagline", banner.description));

  const total = banner.ubers.length;
  const readout = el("span", "readout");
  const timer = { banner };
  if (section === "active" || section === "upcoming") {
    timer.clock = el("span", "clock");
    readout.append(el("span", "label", section === "active" ? "Ends in" : "Starts in"), timer.clock);
  } else {
    readout.append(el("span", "label", section === "ended" ? "Ended" : "Available"), el("span", "clock", section === "ended" ? formatDay(banner.end) : "Always"));
  }
  const more = el("span", "more");
  more.append(el("span", "label", total ? `${total} Uber${total === 1 ? "" : "s"}` : "Details"), el("span", "chevron"));
  const foot = el("span", "card-foot");
  foot.append(readout, more);
  toggle.append(foot);

  const track = el("span", `progress ${tierOf(banner)}`);
  track.setAttribute("aria-hidden", "true");
  timer.bar = el("span");
  track.append(timer.bar);
  ticking.push(timer);
  updateTimer(timer, Date.now());

  const body = el("div", "card-body");
  body.id = `ubers-${banner.id}`;
  const inner = el("div", "card-inner");
  if (total) {
    const list = el("ul", "ubers");
    for (const uber of banner.ubers) list.append(el("li", hits.has(uber) ? "hit" : "", uber));
    inner.append(list);
  } else {
    inner.append(el("p", "muted", "The source has no Uber list for this banner."));
  }
  body.append(inner);

  const setOpen = (open) => {
    card.classList.toggle("open", open);
    toggle.setAttribute("aria-expanded", open);
    if (open) state.open.add(banner.id);
    else state.open.delete(banner.id);
  };
  toggle.setAttribute("aria-controls", body.id);
  toggle.addEventListener("click", () => setOpen(!card.classList.contains("open")));
  setOpen(state.open.has(banner.id));
  const trackLink = el("a", "track-link", "Track this banner →");
  trackLink.href = "#tracker";
  trackLink.setAttribute("aria-label", `Track ${banner.name} in the Seed Tracker`);
  trackLink.addEventListener("click", () => trackBanner(banner.id)); // from tracker.js
  card.append(toggle, trackLink, body, track);
  return card;
}

const EMPTY_TEXT = {
  active: "No banners are running right now.",
  upcoming: "No upcoming banners announced yet.",
  ended: "Nothing has ended in the last few days.",
  permanent: "No always-available capsules right now.",
};

function render() {
  const now = Date.now();
  const query = normalize(state.query.trim());
  const groups = { active: [], upcoming: [], ended: [], permanent: [] };
  ticking = [];
  let shown = 0;

  for (const banner of state.banners) {
    const section = sectionOf(banner, now);
    banner.section = section;
    banner.phase = phaseOf(banner, now);
    if (!section || (state.guaranteedOnly && !["later", "on"].includes(extraPhase(banner, "guaranteed", now)))) continue;
    const hits = new Set(query ? banner.ubers.filter((u) => normalize(u).includes(query)) : []);
    if (query && !hits.size && !normalize(banner.name).includes(query) && !normalize(banner.description).includes(query)) continue;
    groups[section].push({ banner, hits });
    shown++;
  }
  // What happens next comes first; recently ended goes newest first.
  groups.active.sort((a, b) => a.banner.end - b.banner.end);
  groups.upcoming.sort((a, b) => a.banner.start - b.banner.start);
  groups.ended.sort((a, b) => b.banner.end - a.banner.end);

  const filtering = Boolean(query || state.guaranteedOnly);
  const all = state.tab === "all";
  $('[data-category="all"] .count').textContent = shown;
  for (const [name, items] of Object.entries(groups)) {
    $(`[data-category="${name}"] .count`).textContent = items.length;
    const section = $(`[data-section="${name}"]`);
    // One tab shows one group. All shows every group, minus those a search has emptied.
    section.hidden = all ? filtering && !items.length : state.tab !== name || (filtering && !items.length);
    section.classList.toggle("solo", !all); // the tab already names it, so the title is not needed
    $(".cards", section).replaceChildren(
      ...(items.length
        ? items.map(({ banner, hits }) => makeCard(banner, name, hits))
        : [el("p", "empty muted", EMPTY_TEXT[name])]),
    );
  }
  highlightTab();
  const here = all ? shown : groups[state.tab].length;
  $("#status").textContent = !filtering ? ""
    : !shown ? "No banners match. Try another name or turn off Guaranteed Only."
    : all || here === shown ? `${shown} banner${shown === 1 ? "" : "s"} found`
    : `${here} of ${shown} matches are in this tab`;
  renderGuide(groups, filtering && shown > 0);
}

/* ===== Category tabs: each shows one group of banners ===== */
const TAB_NAMES = { active: "Ongoing", upcoming: "Upcoming", ended: "Recently Ended", permanent: "Always Available" };

/** When the chosen tab is empty, offer the tabs that do have something. */
function renderGuide(groups, filtering) {
  const guide = $("#tab-guide");
  const others = Object.entries(groups).filter(([name, items]) => name !== state.tab && items.length);
  guide.hidden = state.tab === "all" || groups[state.tab].length > 0 || !others.length;
  if (guide.hidden) return guide.replaceChildren();
  guide.replaceChildren(
    el("p", "muted", filtering ? `No matches in ${TAB_NAMES[state.tab]}. Try:` : "See what else there is:"),
    ...others.map(([name, items]) => {
      const button = el("button", "btn", `${TAB_NAMES[name]} (${items.length}) →`);
      button.type = "button";
      button.addEventListener("click", () => selectTab(name));
      return button;
    }),
  );
}

/** Light up the chosen tab. */
function highlightTab() {
  const dock = $(".category-tabs");
  for (const tab of dock.querySelectorAll("[data-category]")) {
    const selected = tab.dataset.category === state.tab;
    if (selected && tab.getAttribute("aria-current") !== "true") {
      // On narrow screens the dock scrolls sideways: keep the lit tab in view.
      dock.scrollTo({ left: tab.offsetLeft - (dock.clientWidth - tab.offsetWidth) / 2 });
    }
    tab.setAttribute("aria-current", selected);
  }
}

function selectTab(name) {
  state.tab = name;
  render();
  // If the dock is stuck to the top, go back to where this group starts.
  const start = $('[data-view="gacha"] .hero').getBoundingClientRect().bottom + scrollY;
  if (scrollY > start) scrollTo({ top: start });
}

function setupCategoryTabs() {
  for (const tab of document.querySelectorAll("[data-category]")) {
    tab.addEventListener("click", () => selectTab(tab.dataset.category));
  }
  highlightTab();
}

/* ===== Spotlight ===== */
const SLIDE_MS = 5500;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const spot = { banners: [], index: 0, timer: 0, hover: false, focus: false, ticking: [] };

function scheduleSlide() {
  clearTimeout(spot.timer);
  if (spot.hover || spot.focus || reducedMotion.matches || spot.banners.length < 2) return;
  spot.timer = setTimeout(() => showSlide(spot.index + 1), SLIDE_MS);
}

function showSlide(index) {
  const count = spot.banners.length;
  if (!count) return tintBackdrop(null);
  spot.index = (index + count) % count;
  tintBackdrop(spot.banners[spot.index]);
  document.querySelectorAll(".slide").forEach((slide, i) => slide.classList.toggle("current", i === spot.index));
  document.querySelectorAll(".dot").forEach((dot, i) => dot.setAttribute("aria-current", i === spot.index));
  scheduleSlide();
}

function makeSlide(banner) {
  const live = banner.section === "active";
  const slide = el("button", "slide");
  slide.type = "button";
  slide.append(el("span", `status-pill ${live ? "live" : "soon"}`, live ? "ACTIVE NOW" : "UPCOMING"));
  const title = el("span", "slide-title");
  title.append(el("span", "slide-name", banner.name));
  const rate = makeRate(banner);
  if (rate) title.append(rate);
  const clock = el("span", "clock");
  const when = el("span", "slide-when");
  when.append(live ? "ends in " : "starts in ", clock);
  const timer = { banner, clock };
  spot.ticking.push(timer);
  updateTimer(timer, Date.now());
  const go = el("span", "go", "→");
  go.setAttribute("aria-hidden", "true");
  slide.append(title, when, go);
  slide.addEventListener("click", () => jumpTo(banner));
  return slide;
}

/** Ongoing banners (ending soonest first), then upcoming ones. Search does not filter these. */
function buildSpotlight() {
  const now = Date.now();
  const inSection = (name) => state.banners.filter((b) => sectionOf(b, now) === name);
  const showing = spot.banners[spot.index]?.id;
  for (const b of state.banners) b.section = sectionOf(b, now);
  spot.banners = [
    ...inSection("active").sort((a, b) => a.end - b.end),
    ...inSection("upcoming").sort((a, b) => a.start - b.start),
  ];
  spot.ticking = [];
  $("#spotlight").hidden = !spot.banners.length;
  $(".slides").replaceChildren(...spot.banners.map(makeSlide));
  $(".dots").replaceChildren(...spot.banners.map((banner, i) => {
    const dot = el("button", "dot");
    dot.type = "button";
    dot.setAttribute("aria-label", `Show ${banner.name}, ${dateRange(banner)}`);
    dot.addEventListener("click", () => showSlide(i));
    return dot;
  }));
  $(".spot-nav").hidden = spot.banners.length < 2;
  showSlide(Math.max(0, spot.banners.findIndex((b) => b.id === showing)));
}

function setupSpotlight() {
  const box = $("#spotlight");
  const pause = (key, value) => { spot[key] = value; scheduleSlide(); };
  // Touch screens have no hover, so a tap must not leave the slideshow paused.
  box.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") pause("hover", true); });
  box.addEventListener("pointerleave", () => pause("hover", false));
  box.addEventListener("focusin", (e) => pause("focus", e.target.matches(":focus-visible")));
  box.addEventListener("focusout", () => pause("focus", false));
  $("#spot-prev").addEventListener("click", () => showSlide(spot.index - 1));
  $("#spot-next").addEventListener("click", () => showSlide(spot.index + 1));
}

/** Open a banner's tab, expand its card and flash it. */
function jumpTo(banner) {
  // Clear the search and filter so the card is sure to be there.
  state.query = "";
  state.guaranteedOnly = false;
  $("#search").value = "";
  $("#guaranteed-only").setAttribute("aria-pressed", false);
  state.open.add(banner.id);
  const section = sectionOf(banner, Date.now());
  if (!section) return;
  state.tab = section;
  render();
  const card = $(`[data-section="${section}"] [data-id="${banner.id}"]`);
  if (!card) return;
  card.classList.add("highlight");
  setTimeout(() => card.classList.remove("highlight"), 2500);
  card.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
  $(".card-toggle", card).focus({ preventScroll: true });
}

function tick() {
  const now = Date.now();
  // A banner, or its Guaranteed days, just started or ended.
  if (state.banners.some((b) => phaseOf(b, now) !== b.phase)) {
    buildSpotlight();
    render();
    document.dispatchEvent(new Event("banners-changed")); // for tracker.js
    return;
  }
  for (const timer of [...ticking, ...spot.ticking]) updateTimer(timer, now);
}

async function loadGacha() {
  try {
    const response = await fetch("data/gacha.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const prepare = (permanent) => (b) => ({
      ...b, permanent,
      start: rotationTime(b.start_date),
      end: rotationTime(b.end_date, true),
      guaranteed_from: rotationTime(b.guaranteed_start ?? b.start_date),
      guaranteed_until: rotationTime(b.guaranteed_end ?? b.end_date, true),
      step_up_from: rotationTime(b.step_up_start ?? b.start_date),
      step_up_until: rotationTime(b.step_up_end ?? b.end_date, true),
    });
    state.cats = data.cats;
    state.banners = [...data.banners.map(prepare(false)), ...data.permanent.map(prepare(true))];
    buildSpotlight();
    render();
    if (data.last_updated) {
      const when = new Date(data.last_updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      $("#last-updated").textContent = `Last updated ${when}`;
    } else {
      $("#status").textContent = "No banner data yet. On GitHub, open Actions, choose “Update gacha schedule”, then Run workflow.";
    }
    document.dispatchEvent(new Event("banners-changed")); // for tracker.js
    setInterval(tick, 250); // more often than once a second, so no second is skipped
  } catch (error) {
    console.error(error);
    for (const s of document.querySelectorAll("[data-section], [data-panel], .dock")) s.hidden = true;
    for (const s of ["#status", "#tracker-note"]) $(s).textContent = "The banners could not be loaded. Check your connection and refresh the page.";
  }
}

setupTheme();
setupBackdrop();
showTab();
setupCategoryTabs();
setupSpotlight();
addEventListener("hashchange", () => {
  showTab();
  scrollTo(0, 0);
  if (state.banners.length && location.hash !== "#tracker") render(); // wishlist badges may have changed
});
$("#search").addEventListener("input", (e) => { state.query = e.target.value; render(); });
$("#guaranteed-only").addEventListener("click", (e) => {
  state.guaranteedOnly = !state.guaranteedOnly;
  e.currentTarget.setAttribute("aria-pressed", state.guaranteedOnly);
  render();
});
addEventListener("DOMContentLoaded", loadGacha); // by then tracker.js is ready too
