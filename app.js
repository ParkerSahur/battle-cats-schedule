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
  "Default Black-Blue": { "bg-start": "#05070e", "bg-end": "#0b1e3d", accent: "#4da3ff" },
  "Midnight Purple": { "bg-start": "#0a0612", "bg-end": "#2a1250", accent: "#b98cff" },
  "Deep Forest": { "bg-start": "#040b08", "bg-end": "#0d3527", accent: "#4fe0a0" },
  "Ember": { "bg-start": "#0f0605", "bg-end": "#421410", accent: "#ff8a5c" },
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

const state = { banners: [], query: "", guaranteedOnly: false, open: new Set() };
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
  const frame = el("div", "art");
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

function makeCard(banner, section, hits) {
  const card = el("article", "card");
  const toggle = el("button", "card-toggle");
  toggle.type = "button";
  const art = makeArt(banner.banner_image);
  if (art) toggle.append(art);
  toggle.append(el("span", "card-name", banner.name));

  if (section !== "permanent") {
    const node = el("span", "countdown", countdownText(banner, Date.now()));
    toggle.append(node);
    ticking.push({ banner, node });
  }

  if (banner.description !== banner.name) toggle.append(el("span", "tagline", banner.description));

  const rate = banner.uber_rate != null ? `${banner.uber_rate}% Uber rate` : "";
  const dates = section === "permanent" ? "" : `${formatDate(banner.start)} to ${formatDate(banner.end)}`;
  toggle.append(el("span", "dates muted", [dates, rate].filter(Boolean).join(" · ")));

  const badges = el("span", "badges");
  if (banner.guaranteed) badges.append(el("span", "badge guaranteed", "Guaranteed Uber"));
  if (banner.step_up) badges.append(el("span", "badge step-up", "Step-Up"));
  if (FEST_LABELS[banner.fest_type]) badges.append(el("span", `badge ${banner.fest_type}`, FEST_LABELS[banner.fest_type]));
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

function render() {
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
  for (const [name, items] of Object.entries(groups)) {
    const section = $(`[data-section="${name}"]`);
    const optional = filtering || name === "ended" || name === "permanent" || !state.banners.length;
    section.hidden = !items.length && Boolean(optional);
    $(".count", section).textContent = items.length || "";
    $(".cards", section).replaceChildren(
      ...(items.length
        ? items.map(({ banner, hits }) => makeCard(banner, name, hits))
        : [el("p", "muted", name === "active" ? "No banners are running right now." : "No upcoming banners announced yet.")]),
    );
  }
  $("#status").textContent = !filtering ? ""
    : shown ? `${shown} banner${shown === 1 ? "" : "s"} found`
    : "No banners match. Try another name or turn off Guaranteed Only.";
}

function tick() {
  const now = Date.now();
  // A banner just started or ended: move it to its new section.
  if (state.banners.some((b) => sectionOf(b, now) !== b.section)) return render();
  for (const { banner, node } of ticking) {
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
    for (const s of document.querySelectorAll("[data-section]")) s.hidden = true;
    $("#status").textContent = "The schedule could not be loaded. Check your connection and refresh the page.";
  }
}

setupTheme();
showTab();
addEventListener("hashchange", showTab);
$("#search").addEventListener("input", (e) => { state.query = e.target.value; render(); });
$("#guaranteed-only").addEventListener("click", (e) => {
  state.guaranteedOnly = !state.guaranteedOnly;
  e.currentTarget.setAttribute("aria-pressed", state.guaranteedOnly);
  render();
});
loadGacha();
