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
  $("#reset-theme").addEventListener("click", () => change(DEFAULT_THEME));
}

/* ===== Tabs ===== */
function showTab() {
  const views = [...document.querySelectorAll("[data-view]")];
  const wanted = location.hash.slice(1);
  const current = views.some((v) => v.dataset.view === wanted) ? wanted : views[0].dataset.view;
  for (const view of views) view.hidden = view.dataset.view !== current;
  for (const tab of document.querySelectorAll("[data-tab]")) {
    if (tab.dataset.tab === current) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
}

/* ===== Gacha schedule ===== */
const ROTATION_HOUR = 11; // banners change at 11:00 AM local time
const KEEP_ENDED_MS = 3 * 24 * 3600 * 1000;
const FEST_LABELS = { uberfest: "Uberfest", epicfest: "Epicfest", superfest: "Superfest" };

const state = { banners: [], query: "", guaranteedOnly: false, category: "active", open: new Set() };
const brokenImages = new Set(); // do not retry these every time the list redraws
let ticking = []; // { banner, node } for every countdown on screen

/** "2026-01-31" becomes 11:00 AM on that day in the visitor's own time zone. */
function rotationTime(date) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, ROTATION_HOUR);
}
const normalize = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").toLowerCase();

function sectionOf(banner, now) {
  if (now < banner.start) return "upcoming";
  if (now >= banner.end) return now - banner.end < KEEP_ENDED_MS ? "ended" : null;
  return banner.permanent ? "permanent" : "active";
}

function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}
function countdownText(banner, now) {
  if (now < banner.start) return `Starts in ${duration(banner.start - now)}`;
  if (now < banner.end) return `Ends in ${duration(banner.end - now)}`;
  return "Ended";
}
const formatDate = (date) => date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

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
    frame.closest(".slide")?.classList.remove("has-art");
  });
  img.src = url; // set last, so the settings above apply to the request
  frame.append(img);
  return frame;
}

/** The big "9% UBER" pill, or null when the source gives no rate. */
function makeRate(banner) {
  const rate = banner.uber_rate;
  if (rate == null) return null;
  const tier = rate >= 95 ? "platinum" : rate > 5 ? "boosted" : "standard";
  return el("span", `rate ${tier}`, `${rate}% UBER`);
}

function makeBadges(banner) {
  const badges = el("span", "badges");
  if (banner.guaranteed) badges.append(el("span", "badge guaranteed", "Guaranteed Uber"));
  if (banner.step_up) badges.append(el("span", "badge step-up", "Step-Up"));
  if (FEST_LABELS[banner.fest_type]) badges.append(el("span", `badge ${banner.fest_type}`, FEST_LABELS[banner.fest_type]));
  return badges;
}

const dateRange = (banner) => `${formatDate(banner.start)} to ${formatDate(banner.end)}`;

function makeCard(banner, section, hits) {
  const card = el("article", "card");
  card.dataset.id = banner.id;
  const toggle = el("button", "card-toggle");
  toggle.type = "button";
  const art = makeArt(banner.banner_image);
  if (art) toggle.append(art);
  toggle.append(el("span", "card-name", banner.name));

  if (banner.description !== banner.name) toggle.append(el("span", "tagline", banner.description));

  const stats = el("span", "stats");
  const rate = makeRate(banner);
  if (rate) stats.append(rate);
  if (section !== "permanent") {
    const node = el("span", "countdown", countdownText(banner, Date.now()));
    stats.append(node);
    ticking.push({ banner, node });
    toggle.append(stats, el("span", "dates muted", dateRange(banner)));
  } else {
    toggle.append(stats);
  }

  const badges = makeBadges(banner);
  if (hits.size) {
    const [first] = hits;
    badges.append(el("span", "badge match", hits.size === 1 ? `Has ${first}` : `Has ${first} +${hits.size - 1} more`));
  }
  toggle.append(badges);
  const total = banner.ubers.length;
  toggle.append(el("span", "more", total ? `${total} featured Uber${total === 1 ? "" : "s"}` : "Details"));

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
  card.append(toggle, body);
  return card;
}

const EMPTY_TEXT = {
  active: "No banners are running right now.",
  upcoming: "No upcoming banners announced yet.",
  ended: "Nothing has ended in the last few days.",
  permanent: "No always-available capsules right now.",
};

/** autoSwitch: after a search or filter change, leave a tab that has no matches. */
function render({ autoSwitch = false } = {}) {
  const now = Date.now();
  const query = normalize(state.query.trim());
  const groups = { active: [], upcoming: [], ended: [], permanent: [] };
  ticking = [];
  let shown = 0;

  for (const banner of state.banners) {
    const section = sectionOf(banner, now);
    banner.section = section;
    if (!section || (state.guaranteedOnly && !banner.guaranteed)) continue;
    const hits = new Set(query ? banner.ubers.filter((u) => normalize(u).includes(query)) : []);
    if (query && !hits.size && !normalize(banner.name).includes(query) && !normalize(banner.description).includes(query)) continue;
    groups[section].push({ banner, hits });
    shown++;
  }
  // What happens next comes first; recently ended goes newest first.
  groups.active.sort((a, b) => a.banner.end - b.banner.end);
  groups.upcoming.sort((a, b) => a.banner.start - b.banner.start);
  groups.ended.sort((a, b) => b.banner.end - a.banner.end);

  const filtering = query || state.guaranteedOnly;
  if (autoSwitch && filtering && !groups[state.category].length) {
    state.category = Object.keys(groups).find((name) => groups[name].length) ?? state.category;
  }
  for (const [name, items] of Object.entries(groups)) {
    $(`[data-category="${name}"] .count`).textContent = `(${items.length})`;
    $(`[data-section="${name}"] .cards`).replaceChildren(
      ...(items.length
        ? items.map(({ banner, hits }) => makeCard(banner, name, hits))
        : [el("p", "empty muted", filtering ? "No matches in this tab." : EMPTY_TEXT[name])]),
    );
  }
  showCategory(state.category);
  $("#status").textContent = !filtering ? ""
    : shown ? `${shown} banner${shown === 1 ? "" : "s"} found`
    : "No banners match. Try another name or turn off Guaranteed Only.";
}

/* ===== Category tabs ===== */
function showCategory(name) {
  state.category = name;
  for (const tab of document.querySelectorAll("[data-category]")) {
    const selected = tab.dataset.category === name;
    tab.setAttribute("aria-selected", selected);
    tab.tabIndex = selected ? 0 : -1;
  }
  for (const panel of document.querySelectorAll("[data-section]")) panel.hidden = panel.dataset.section !== name;
}

function setupCategoryTabs() {
  const tabs = [...document.querySelectorAll("[data-category]")];
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => showCategory(tab.dataset.category));
    tab.addEventListener("keydown", (e) => { // left and right arrows move between tabs
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      showCategory(next.dataset.category);
      next.focus();
    });
  });
  showCategory(state.category);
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
  if (!count) return;
  spot.index = (index + count) % count;
  document.querySelectorAll(".slide").forEach((slide, i) => slide.classList.toggle("current", i === spot.index));
  document.querySelectorAll(".dot").forEach((dot, i) => dot.setAttribute("aria-current", i === spot.index));
  scheduleSlide();
}

function makeSlide(banner) {
  const live = banner.section === "active";
  const slide = el("button", "slide");
  slide.type = "button";
  const art = makeArt(banner.banner_image);
  if (art) {
    slide.classList.add("has-art");
    slide.append(art);
  }
  const info = el("span", "slide-info");
  info.append(el("span", `status-pill ${live ? "live" : "soon"}`, live ? "ACTIVE NOW" : "UPCOMING"));
  info.append(el("span", "slide-name", banner.name));
  if (banner.description !== banner.name) info.append(el("span", "slide-tagline", banner.description));
  const stats = el("span", "stats");
  const rate = makeRate(banner);
  const countdown = el("span", "countdown", countdownText(banner, Date.now()));
  if (rate) stats.append(rate);
  stats.append(countdown);
  spot.ticking.push({ banner, node: countdown });
  info.append(stats, makeBadges(banner), el("span", "dates muted", dateRange(banner)));
  slide.append(info);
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
  state.category = sectionOf(banner, Date.now());
  render();
  const card = $(`[data-section="${state.category}"] [data-id="${banner.id}"]`);
  if (!card) return;
  card.classList.add("highlight");
  setTimeout(() => card.classList.remove("highlight"), 2500);
  card.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
  $(".card-toggle", card).focus({ preventScroll: true });
}

function tick() {
  const now = Date.now();
  // A banner just started or ended: move it to its new section.
  if (state.banners.some((b) => sectionOf(b, now) !== b.section)) {
    buildSpotlight();
    return render();
  }
  for (const { banner, node } of [...ticking, ...spot.ticking]) {
    const text = countdownText(banner, now);
    if (node.textContent !== text) node.textContent = text;
  }
}

async function loadGacha() {
  try {
    const response = await fetch("data/gacha.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const prepare = (permanent) => (b) => ({ ...b, permanent, start: rotationTime(b.start_date), end: rotationTime(b.end_date) });
    state.banners = [...data.banners.map(prepare(false)), ...data.permanent.map(prepare(true))];
    buildSpotlight();
    render();
    if (data.last_updated) {
      const when = new Date(data.last_updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      $("#last-updated").textContent = `Last updated ${when}`;
    } else {
      $("#status").textContent = "No banner data yet. On GitHub, open Actions, choose “Update gacha schedule”, then Run workflow.";
    }
    setInterval(tick, 1000);
  } catch (error) {
    console.error(error);
    for (const s of document.querySelectorAll("[data-section], .category-tabs")) s.hidden = true;
    $("#status").textContent = "The schedule could not be loaded. Check your connection and refresh the page.";
  }
}

setupTheme();
showTab();
setupCategoryTabs();
setupSpotlight();
addEventListener("hashchange", showTab);
$("#search").addEventListener("input", (e) => { state.query = e.target.value; render({ autoSwitch: true }); });
$("#guaranteed-only").addEventListener("click", (e) => {
  state.guaranteedOnly = !state.guaranteedOnly;
  e.currentTarget.setAttribute("aria-pressed", state.guaranteedOnly);
  render({ autoSwitch: true });
});
loadGacha();
