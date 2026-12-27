/* The Cat Stats page, the full stat sheet, Compare, and the quick drawer the other pages open.
 * The maths is in cat-stats-engine.js.
 * Uses from app.js: $, el, state, normalize, brokenImages, currentView. From tracker.js: button, makeCombo, findOnBanners.
 * They use from here: CatPages.peek(catId).
 *
 * Addresses: #stats is the list, #stats/cat-26 is one cat, #stats/compare-26-544 is two cats. */
"use strict";

const CatPages = (() => {
  const LEVEL_KEY = "bc-stats-level";
  const SLIDER_MAX = 60;   // the number box goes higher, up to the cat's own limit
  const LIST_LEVEL = 30;   // the cards and the sorting use this level
  const PAGE = 48;         // cards added at a time
  const FORMS = ["Normal", "Evolved", "True", "Ultra"];
  const RARITY_CLASS = ["normal", "special", "rare", "super", "uber", "legend"];
  const TRAIT_ORDER = ["Red", "Floating", "Black", "Metal", "Angel", "Alien", "Zombie", "Relic", "Aku", "Traitless"];

  /* Ability filters: name -> ability numbers in the engine, or a test. */
  const ABILITIES = {
    "Wave": [12, 13], "Surge": [14, 15], "Explosion": [45], "Freeze": [22], "Slow": [23], "Knockback": [30],
    "Weaken": [21], "Curse": [33], "Dodge": [32], "Massive Damage": [28], "Insane Damage": [29],
    "Strong Against": [25], "Resistant": [26], "Insanely Tough": [27], "Critical": [4], "Savage Blow": [9],
    "Strengthen": [1], "Survive": [2], "Barrier Breaker": [7], "Shield Piercer": [8], "Zombie Killer": [5],
    "Soulstrike": [6], "Metal Killer": [44], "Colossus Slayer": [17], "Behemoth Slayer": [18], "Sage Slayer": [42],
    "Wave Shield": [16], "Counter-Surge": [40], "Conjure": [43], "Extra Money": [10],
    "Long Distance": (s) => s.effectiveRange?.type === "Long Distance",
    "Omni Strike": (s) => s.effectiveRange?.type === "Omni Strike",
  };
  const hasAbility = (stats, name) => {
    const test = ABILITIES[name];
    return typeof test === "function" ? test(stats) : stats.abilities.some((a) => test.includes(a.id));
  };

  const SORTS = {
    id: ["ID", (a, b) => a.id - b.id],
    dps: ["DPS (highest)", (a, b) => b.shown.stats.dps - a.shown.stats.dps],
    hp: ["HP (highest)", (a, b) => b.shown.stats.hp - a.shown.stats.hp],
    range: ["Range (longest)", (a, b) => b.shown.stats.range - a.shown.stats.range],
    cost: ["Cost (lowest)", (a, b) => a.shown.stats.cost - b.shown.stats.cost],
    speed: ["Speed (fastest)", (a, b) => b.shown.stats.speed - a.shown.stats.speed],
    rank: ["Uber ranking (best)", (a, b) => (placeOf(a.id)?.rank ?? 9999) - (placeOf(b.id)?.rank ?? 9999)],
  };

  const whole = (n) => Math.round(n).toLocaleString();
  const secs = (n) => (n == null ? "—" : `${n.toFixed(2)}s`);
  /** Every number on a stat sheet. `better` is 1 when more is better, -1 when less is, 0 for neither. */
  const STATS = [
    { label: "HP", value: (s) => s.hp, show: whole, better: 1, quick: true },
    { label: "Damage", value: (s) => s.atk, show: whole, better: 1, quick: true,
      note: (s) => (s.hits.length > 1 ? s.hits.map((h) => whole(h.damage)).join(" + ") : "") },
    { label: "DPS", value: (s) => s.dps, show: whole, better: 1, quick: true },
    { label: "Range", value: (s) => s.range, show: whole, better: 1, quick: true,
      note: (s) => (s.effectiveRange ? `${s.effectiveRange.type}: hits ${s.effectiveRange.min} to ${s.effectiveRange.max}` : "") },
    { label: "Attack every", value: (s) => s.attackCycleSec, show: secs, better: -1, quick: true,
      tileNote: (s) => `Foreswing ${secs(s.foreswingSec)}` },
    { label: "Foreswing", value: (s) => s.foreswingSec, show: secs, better: -1, compareOnly: true },
    { label: "Speed", value: (s) => s.speed, show: whole, better: 1, quick: true },
    { label: "Knockbacks", value: (s) => s.kb, show: whole, better: 0 },
    { label: "Cost (Ch. 2)", value: (s) => s.cost, show: (n) => (n ? `${whole(n)}¢` : "—"), better: -1, quick: true },
    { label: "Cooldown", value: (s) => s.rechargeSec, show: secs, better: -1, quick: true },
    { label: "Target", value: (s) => s.targetType, show: String, better: 0 },
    { label: "Uber ranking", value: (s) => s.rank, show: (n) => (n ? `#${n}` : "—"), better: -1, compareOnly: true },
  ];

  /* ===== Loading ===== */
  let data = null;     // the parsed file, once it is here
  let loading = null;  // the download in progress
  let units = [];      // one entry per cat for the list

  /* The Uber ranking from Nio's video, in data/uber-ranking.json. It ranks a cat, not a form or a level. */
  let ranking = null;       // the parsed file, or null if it did not load
  const places = new Map(); // cat ID -> its line in the ranking
  const placeOf = (id) => places.get(Number(id));

  /** The page works without the ranking, so a failure here is not passed on. */
  async function loadRanking() {
    try {
      const response = await fetch("data/uber-ranking.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      for (const place of json.ranking) if (place.id) places.set(place.id, place);
      ranking = json;
    } catch (error) {
      console.error(error);
    }
  }

  /** Download the stats the first time they are needed, then keep them. */
  function load() {
    const stats = () => fetch("data/cat-stats.json", { cache: "no-cache" }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });
    loading ??= Promise.all([stats(), ranking ?? loadRanking()])
      .then(([json]) => {
        data = json;
        units = Object.keys(json.cats).map(makeUnit).filter(isPlayable);
      })
      .catch((error) => {
        loading = null; // so that Try Again can
        throw error;
      });
    return loading;
  }

  function makeUnit(id) {
    const cat = data.cats[id];
    const forms = cat.forms.map((form, index) => ({
      index, name: form.n, search: normalize(form.n),
      stats: CatStats.compute(CatStats.getForm(data, id, index), { level: LIST_LEVEL }),
    }));
    return { id: Number(id), rarity: cat.rarity, forms, shown: forms.at(-1) };
  }
  /** Spirits cannot be deployed, and a dummy entry has no real name. Both stay out of the list. */
  const isPlayable = (unit) => unit.forms[0].stats.cost > 0 && !/^Cat \d+ \(Form/.test(unit.forms[0].name);

  function failed(retry) {
    const box = el("div", "panel empty-state");
    box.append(el("p", "", "The cat stats could not be loaded. Check your connection."), button("btn primary", "Try Again", retry));
    return box;
  }

  /* ===== Shared pieces ===== */
  const formOf = (id, index) => CatStats.getForm(data, id, index);

  /** The cat's picture, or its first letter if the picture does not load. */
  function makeIcon(url, name, className = "") {
    const frame = el("span", `unit-icon ${className}`);
    const fallback = () => frame.replaceChildren(el("span", "unit-letter", name.trim()[0]));
    if (brokenImages.has(url)) {
      fallback();
      return frame;
    }
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.width = 104;
    img.height = 79;
    img.crossOrigin = "anonymous"; // lets sw.js keep a copy
    img.addEventListener("error", () => { brokenImages.add(url); fallback(); });
    img.src = url;
    frame.append(img);
    return frame;
  }

  const rarityTag = (rarity) => el("span", `rarity ${RARITY_CLASS[rarity]}`, CatStats.RARITIES[rarity]);
  const traitClass = (name) => `t-${name.toLowerCase().replace(" ", "-")}`;

  function chip(className, text, title) {
    const node = el("span", `stat-chip ${className}`, text);
    if (title) node.title = title;
    return node;
  }

  function loadLevel() {
    let saved = 0;
    try { saved = Number(localStorage.getItem(LEVEL_KEY)); } catch { /* private mode */ }
    return Number.isInteger(saved) && saved > 0 ? saved : LIST_LEVEL;
  }
  let level = loadLevel();
  function saveLevel(value) {
    level = value;
    try { localStorage.setItem(LEVEL_KEY, value); } catch { /* private mode */ }
  }

  /** Slider and number box. `set(level, max)` changes them from outside. */
  function levelControl(onChange) {
    const node = el("div", "level");
    const slider = el("input");
    const box = el("input");
    slider.type = "range";
    box.type = "number";
    box.inputMode = "numeric";
    slider.min = box.min = 1;
    slider.setAttribute("aria-label", "Level");
    box.setAttribute("aria-label", "Level, as a number");
    let max = SLIDER_MAX;
    const show = (value, source) => {
      if (source !== slider) slider.value = value;
      if (source !== box) box.value = value;
      slider.style.setProperty("--fill", `${((slider.value - 1) / (slider.max - 1 || 1)) * 100}%`);
    };
    const change = (source) => {
      const typed = Math.trunc(Number(source.value));
      if (typed < 1) return; // the box is empty for a moment while typing
      const value = Math.min(typed, max);
      show(value, value === typed ? source : null);
      onChange(value);
    };
    slider.addEventListener("input", () => change(slider));
    box.addEventListener("input", () => change(box));
    const limit = el("span", "muted");
    box.addEventListener("blur", () => { if (!(box.value >= 1)) box.value = slider.value; });
    node.append(el("span", "label", "Level"), slider, box, limit);
    return {
      node,
      set(value, newMax) {
        max = newMax;
        slider.max = Math.min(max, SLIDER_MAX);
        box.max = max;
        limit.textContent = `/ ${max}`;
        show(Math.min(value, max));
      },
    };
  }

  /** Normal | Evolved | True | Ultra, only the ones this cat has. */
  function formDock(id, chosen, onPick) {
    const dock = el("div", "form-dock");
    dock.setAttribute("role", "group");
    dock.setAttribute("aria-label", "Form");
    dock.append(...data.cats[id].forms.map((form, i) => {
      const tab = button("", FORMS[i], () => onPick(i));
      tab.title = form.n;
      tab.setAttribute("aria-pressed", i === chosen);
      return tab;
    }));
    return dock;
  }

  /** On/off button that keeps its own look. */
  function toggle(text, on, onChange) {
    const node = button("btn small", text, () => {
      const next = node.getAttribute("aria-pressed") !== "true";
      node.setAttribute("aria-pressed", next);
      onChange(next);
    });
    node.setAttribute("aria-pressed", on);
    return node;
  }

  /** "#12", gold for the top 10. Null for a cat without a place. */
  function rankBadge(id) {
    const place = placeOf(id);
    if (!place) return null;
    const badge = el("span", `rank-badge${place.rank <= 10 ? " top" : ""}`, `#${place.rank}`);
    badge.title = `Number ${place.rank} of ${ranking.ranking.length} in ${ranking.source.author}'s Uber ranking`;
    return badge;
  }

  /** The Uber ranking box on a stat sheet: the place, a line from worst to best, and the video. */
  function rankPanel(id) {
    if (!ranking || CatStats.RARITIES[data.cats[id].rarity] !== "Uber Rare") return [];
    const { source, ranking: { length: total } } = ranking;
    const place = placeOf(id);
    const box = el("section", `rank-panel${place?.rank <= 10 ? " top" : ""}`);
    const link = el("a", "", place ? `Watch ${source.author}'s reasons →` : `${source.author}'s video →`);
    link.href = place ? `${source.url}&t=${place.time}s` : source.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.title = source.title;
    const head = el("div", "rank-head");
    head.append(el("p", "label", "Uber ranking"), link);
    const text = el("p", "rank-place");
    if (!place) {
      text.append(el("strong", "", "Not ranked"), el("span", "muted", `Not in ${source.author}'s list of ${total} Ubers`));
      box.append(head, text);
      return [box];
    }
    const below = Math.round(((total - place.rank) / (total - 1)) * 100);
    text.append(el("strong", "", `#${place.rank}`), el("span", "muted", `of ${total}${place.rank <= 10 ? " · Top 10" : ""}`));
    const line = el("div", "rank-line");
    line.setAttribute("aria-hidden", "true");
    const dot = el("i");
    line.style.setProperty("--at", `${below}%`);
    line.append(dot);
    const ends = el("div", "rank-ends");
    ends.setAttribute("aria-hidden", "true");
    ends.append(el("span", "", `#${total}`), el("span", "", "#1"));
    box.append(head, text, line, ends);
    return [box];
  }

  /** A picture of where hits land. The cat stands at 0; enemies come from the right. */
  function reachBar(stats) {
    const areas = stats.effectiveRange ? stats.hits.map((h) => h.range) : [{ min: 0, max: stats.range }];
    const left = Math.min(0, ...areas.map((a) => a.min));
    const right = Math.max(stats.range, ...areas.map((a) => a.max));
    const at = (n) => ((n - left) / (right - left || 1)) * 100;
    const bar = el("div", "reach");
    bar.setAttribute("aria-hidden", "true"); // the numbers are written above it
    const line = el("div", "reach-line");
    const seen = new Set();
    for (const { min, max } of areas) {
      if (seen.has(`${min},${max}`)) continue;
      seen.add(`${min},${max}`);
      const band = el("i", "reach-band");
      band.style.left = `${at(min)}%`;
      band.style.width = `${at(max) - at(min)}%`;
      line.append(band);
    }
    for (const [className, n] of [["reach-cat", 0], ["reach-stand", stats.range]]) {
      const mark = el("i", className);
      mark.style.left = `${at(n)}%`;
      line.append(mark);
    }
    const key = el("div", "reach-key");
    key.append(el("span", "k-cat", "Cat"), el("span", "k-stand", `Stands at ${stats.range}`), el("span", "k-band", "Hits here"));
    bar.append(line, key);
    return bar;
  }

  const CONTROL = new Set([21, 22, 23, 30, 33]);                                     // holds enemies back
  const DEFENSE = new Set([2, 11, 16, 26, 27, 32, 40]);                              // keeps the cat alive
  const abilityClass = (id) => (CONTROL.has(id) ? "control" : DEFENSE.has(id) ? "defense" : "offense");

  /** Traits, abilities and immunities. With `details`, each ability also gets a full sentence. */
  function chipGroups(stats, details) {
    const group = (title, nodes, className = "stat-chips") => {
      if (!nodes.length) return [];
      const box = el("div", "chip-group");
      const row = el("div", className);
      row.append(...nodes);
      box.append(el("p", "label", title), row);
      return [box];
    };
    const abilities = stats.abilities.map((ability) => {
      const node = chip(abilityClass(ability.id), ability.short, ability.text);
      if (!details) return node;
      const line = el("p", "ability");
      line.append(node, el("span", "muted", ability.text));
      if (ability.spiritId) line.append(spiritLink(ability.spiritId));
      return line;
    });
    return [
      ...group("Target traits", stats.traits.map((t) => chip(`trait ${traitClass(t)}`, t))),
      ...group("Abilities", abilities, details ? "ability-list" : "stat-chips"),
      ...group("Immunities and resistances", [
        ...stats.immunities.map((name) => chip("immune", `Immune to ${name}`)),
        ...stats.resistances.map((r) => chip("resist", `Resist ${r.name} ${r.percent}%`)),
      ]),
    ];
  }
  function spiritLink(id) {
    const link = el("a", "", "See the spirit →");
    link.href = `#stats/cat-${id}`;
    return link;
  }

  /** The grid of numbers. Built once, then only the text changes, so dragging the slider is instant. */
  function statGrid(quick) {
    const node = el("dl", `stat-grid${quick ? " quick" : ""}`);
    const tiles = STATS.filter((stat) => (quick ? stat.quick : !stat.compareOnly)).map((stat) => {
      const tile = el("div", "stat-tile");
      const value = el("dd", "stat-value");
      const note = el("dd", "stat-note");
      tile.append(el("dt", "label", stat.label), value, note);
      node.append(tile);
      return { stat, value, note };
    });
    return {
      node,
      update(stats) {
        for (const { stat, value, note } of tiles) {
          value.textContent = stat.show(stat.value(stats));
          note.textContent = (stat.note ?? stat.tileNote)?.(stats) ?? "";
        }
      },
    };
  }

  /* ===== The stat sheet: used full size and in the drawer ===== */

  /** Draw a cat into `box`. `view` is { id, form, level, treasures, talents } and changes with the controls. */
  function drawSheet(box, view, quick) {
    const cat = data.cats[view.id];
    const head = el("div", "sheet-head");
    const dock = el("div");
    const grid = statGrid(quick);
    const reach = el("div");
    const chips = el("div", "chip-groups");
    const talents = el("div");

    const control = levelControl((value) => { view.level = value; saveLevel(value); update(); });
    const switches = el("div", "sheet-switches");
    if (!quick) switches.append(toggle("All Treasures", view.treasures, (on) => { view.treasures = on; update(); }));

    /** After a change of level, treasures or talents. */
    function update() {
      const stats = CatStats.compute(formOf(view.id, view.form), { level: view.level, allTreasures: view.treasures, talents: view.talents });
      grid.update(stats);
      const heading = !quick && $(".sheet-name", box.parentElement);
      if (heading) heading.textContent = `${formOf(view.id, view.form).n} · Lv. ${Math.min(view.level, formOf(view.id, view.form).maxLevel)}`;
      reach.replaceChildren(reachBar(stats));
      chips.replaceChildren(...chipGroups(stats, !quick));
    }
    /** After a change of form, too. */
    function redraw() {
      const form = formOf(view.id, view.form);
      const title = el("div", "sheet-title");
      const tags = el("p", "sheet-tags");
      tags.append(rarityTag(cat.rarity), el("span", "muted", `ID ${view.id}`));
      title.append(el("h2", "", form.n), tags);
      head.replaceChildren(makeIcon(form.icon, form.n, "large"), title);
      const refocus = dock.contains(document.activeElement);
      dock.replaceChildren(formDock(view.id, view.form, (i) => { view.form = i; redraw(); }));
      if (refocus) dock.querySelector('[aria-pressed="true"]').focus();
      control.set(view.level, form.maxLevel);
      if (!quick) talents.replaceChildren(...talentList(form, view, update));
      update();
    }

    const controls = el("div", "sheet-controls");
    controls.append(control.node, switches);
    box.append(head, dock, ...rankPanel(view.id), controls, grid.node, reach, chips, talents);
    redraw();
  }

  /** Talents with a switch each, and one for all of them. A talent is either off or at its highest level. */
  function talentList(form, view, update) {
    const list = form.talents ? CatStats.compute(form).talents : [];
    if (!list.length) {
      return data.cats[view.id].talents ? [el("p", "muted", "This cat's talents work in its True Form.")] : [];
    }
    const box = el("section", "talents");
    const head = el("div", "talents-head");
    const boxes = [];
    const isOn = (talent) => Boolean(view.talents[talent.id]);
    const set = (talent, on) => {
      if (on) view.talents[talent.id] = talent.maxLevel;
      else delete view.talents[talent.id];
    };
    const all = toggle("Max All Talents", list.every(isOn), (on) => {
      for (const talent of list) set(talent, on);
      boxes.forEach((input) => { input.checked = on; });
      update();
    });
    head.append(el("h3", "", "Talents"), all);
    box.append(head);
    for (const ultra of [false, true]) {
      const some = list.filter((t) => t.ultra === ultra);
      if (!some.length) continue;
      if (ultra) box.append(el("p", "label", "Ultra Talents"));
      const rows = el("ul", "talent-list");
      rows.append(...some.map((talent) => {
        const input = el("input", "talent-switch");
        input.type = "checkbox";
        input.checked = isOn(talent);
        input.addEventListener("change", () => {
          set(talent, input.checked);
          all.setAttribute("aria-pressed", list.every(isOn));
          update();
        });
        boxes.push(input);
        const label = el("label");
        const text = el("span");
        text.append(el("strong", "", talent.name), el("span", "muted", [talent.text, talent.maxLevel > 1 && `${talent.maxLevel} levels`].filter(Boolean).join(" · ")));
        label.append(text, input);
        const row = el("li");
        row.append(label);
        return row;
      }));
      box.append(rows);
    }
    return [box];
  }

  /* ===== Dialogs ===== */
  const sheet = $("#unit-sheet");
  const drawer = $("#unit-drawer");

  /** Empty a dialog, give it a close button, open it, and return the box to fill. */
  function openDialog(dialog, title) {
    const bar = el("div", "sheet-bar");
    const close = button("btn small", "Close", () => dialog.close());
    bar.append(el("p", "label", title), close);
    const body = el("div", "sheet-body");
    dialog.replaceChildren(bar, body);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    return body;
  }
  function closeOnOutsideTap(dialog) {
    dialog.addEventListener("click", (e) => {
      if (e.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
    });
  }
  function skeleton() {
    const box = el("div", "skeleton-sheet");
    box.setAttribute("aria-label", "Loading");
    box.append(...Array.from({ length: 5 }, () => el("i", "skeleton")));
    return box;
  }

  const newView = (id, form) => ({ id, form: form ?? data.cats[id].forms.length - 1, level, treasures: true, talents: {} });
  /** Remember which form to open when moving to #stats/cat-..., from a card or the drawer. */
  let nextForm = null;

  /** The quick drawer, over whatever page is open. */
  let peeks = 0;
  async function peek(id) {
    const turn = ++peeks;
    const body = openDialog(drawer, "Quick stats");
    if (!data) body.append(skeleton());
    try {
      await load();
    } catch (error) {
      console.error(error);
      if (turn === peeks) body.replaceChildren(failed(() => peek(id)));
      return;
    }
    if (turn !== peeks || !drawer.open) return; // closed, or another cat was tapped meanwhile
    if (!data.cats[id]) return body.replaceChildren(el("p", "muted", "No stats for this cat yet."));
    body.replaceChildren();
    const view = newView(id);
    drawSheet(body, view, true);
    const full = el("a", "btn primary wide", "View Full Stats →");
    full.href = `#stats/cat-${id}`;
    full.addEventListener("click", () => { nextForm = view.form; });
    body.append(full);
  }

  function bannersButton(id) {
    const node = button("btn primary", "", () => findOnBanners(id));
    node.append(el("span", "wide-only", "Find on "), "Banners →");
    return node;
  }

  function showCat(id) {
    const body = openDialog(sheet, "Stat sheet");
    const title = $(".sheet-bar .label", sheet);
    title.classList.add("wide-only");
    title.after(el("p", "sheet-name narrow-only"));
    const view = newView(id, nextForm);
    nextForm = null;
    const actions = el("div", "actions sheet-actions");
    if (state.cats[id]) actions.append(bannersButton(id));
    actions.append(button("btn", "Compare", () => {
      compareWith = view;
      cameFromList = false;
      history.replaceState(null, "", `#stats/compare-${id}`);
      route();
    }));
    drawSheet(body, view, false);
    $(".sheet-switches", body).append(actions);
  }

  /* ===== Compare ===== */
  let compareWith = null; // the view of the stat sheet that Compare was pressed on

  function showCompare(leftId, rightId) {
    const body = openDialog(sheet, "Compare");
    const sides = [leftId, rightId].map((id) => (data.cats[id] ? newView(id) : null));
    if (compareWith?.id === leftId) sides[0] = { ...compareWith, talents: { ...compareWith.talents } };
    compareWith = null;
    let synced = false; // each cat has its own level until Sync Levels is pressed
    let treasures = sides[0]?.treasures ?? true;
    const order = units.map((u) => u.id).sort((a, b) => data.cats[b].rarity - data.cats[a].rarity || a - b);
    const byId = new Map(units.map((u) => [u.id, u]));

    const top = el("div", "sheet-switches");
    top.append(
      toggle("Sync Levels", synced, (on) => { synced = on; if (on && sides[0] && sides[1]) setLevel(1, sides[0].level); }),
      toggle("All Treasures", treasures, (on) => { treasures = on; update(); }),
    );
    const columns = el("div", "versus");
    const table = el("div", "versus-table");
    const foot = el("div", "versus versus-foot");
    const heads = sides.map((_, i) => makeSide(i));
    columns.append(...heads.map((h) => h.node));
    body.append(top, columns, table, foot);

    function setLevel(i, value) {
      sides[i].level = value;
      heads[i].control.set(value, data.cats[sides[i].id].max);
      update();
    }

    function makeSide(i) {
      const node = el("div", "versus-side");
      const pick = el("div", "combo");
      const info = el("div", "versus-info");
      const dock = el("div");
      const talents = el("div");
      const combo = makeCombo(pick, {
        label: i ? "Second cat" : "First cat",
        placeholder: i ? "Pick another cat" : "Pick a cat",
        getIds: () => order,
        nameOf: (id) => data.cats[id].forms.at(-1).n,
        badgeOf: (id) => rarityTag(data.cats[id].rarity),
        matches: (id, query) => matchesQuery(byId.get(id), query),
        onPick: (id) => {
          if (!id || id === sides[i]?.id) return;
          sides[i] = { ...newView(id), level: sides[synced ? 1 - i : i]?.level ?? level };
          history.replaceState(null, "", `#stats/compare-${sides.map((s) => s?.id ?? 0).join("-")}`);
          draw();
          update();
        },
      });
      const control = levelControl((value) => {
        sides[i].level = value;
        if (synced && sides[1 - i]) setLevel(1 - i, value);
        else update();
      });
      function draw() {
        const view = sides[i];
        control.node.hidden = !view;
        if (!view) return info.replaceChildren(el("p", "muted", "Search by name or ID."));
        const form = formOf(view.id, view.form);
        combo.set(view.id);
        const title = el("div");
        title.append(el("h3", "", form.n), rarityTag(form.rarity));
        info.replaceChildren(makeIcon(form.icon, form.n), title);
        const refocus = dock.contains(document.activeElement);
        dock.replaceChildren(formDock(view.id, view.form, (f) => { view.form = f; draw(); update(); }));
        if (refocus) dock.querySelector('[aria-pressed="true"]').focus();
        control.set(view.level, form.maxLevel);
        talents.replaceChildren(...(form.talents ? [toggle("Max Talents", Object.keys(view.talents).length > 0, (on) => {
          view.talents = on ? CatStats.maxTalents(form) : {};
          update();
        })] : []));
      }
      node.append(pick, info, dock, control.node, talents);
      draw();
      return { node, control };
    }

    function update() {
      const [a, b] = sides.map((v) => v && {
        ...CatStats.compute(formOf(v.id, v.form), { level: v.level, allTreasures: treasures, talents: v.talents }),
        rank: placeOf(v.id)?.rank ?? null,
      });
      const rows = STATS.filter((stat) => stat.label !== "Uber ranking" || a?.rank || b?.rank);
      table.replaceChildren(...rows.map((stat) => {
        const row = el("div", "versus-row");
        const values = [a, b].map((s) => (s ? stat.value(s) : null));
        const known = values.every((v) => v != null) && stat.better;
        const cells = [a, b].map((s, i) => {
          const wins = known && (values[i] - values[1 - i]) * stat.better > 0;
          const cell = el("div", `versus-value${wins ? " better" : ""}`);
          cell.append(el("strong", "", s ? stat.show(values[i]) : "—"));
          if (wins) cell.append(el("span", "sr-only", "better"));
          if (s && stat.note?.(s)) cell.append(el("span", "stat-note", stat.note(s)));
          return cell;
        });
        row.append(cells[0], el("span", "label", stat.label), cells[1]);
        return row;
      }));
      foot.replaceChildren(...[a, b].map((s) => {
        const side = el("div", "chip-groups");
        if (s) side.append(...chipGroups(s, false));
        return side;
      }));
    }
    update();
    if (!sides[1] && sides[0]) $(".versus-side:last-child input", columns).focus();
  }

  /* ===== The list ===== */
  const filter = { query: "", rarity: null, traits: new Set(), abilities: new Set(), sort: "id" };
  let results = [];
  let drawn = 0;

  const matchesQuery = (unit, query) => !query || String(unit.id) === query || unit.forms.some((f) => f.search.includes(query));

  /** The highest form that fits everything asked for, or undefined. */
  function bestForm(unit, query) {
    const byId = String(unit.id) === query;
    return unit.forms.findLast((form) =>
      (!query || byId || form.search.includes(query)) &&
      [...filter.traits].every((t) => form.stats.traits.includes(t)) &&
      [...filter.abilities].every((name) => hasAbility(form.stats, name)));
  }

  function refresh() {
    const active = filter.query.trim() || filter.rarity !== null || filter.traits.size || filter.abilities.size;
    $("#unit-clear").hidden = !active;
    const used = (filter.rarity !== null) + filter.traits.size + filter.abilities.size + (filter.sort !== $("#unit-sort").options[0]?.value);
    $("#unit-filters-toggle").textContent = used && $("#unit-sort").options.length ? `Filters (${used})` : "Filters";
    $("#unit-ability-count").textContent = filter.abilities.size;
    $("#unit-ability-count").hidden = !filter.abilities.size;
    if (!data) return;
    const query = normalize(filter.query.trim());
    results = [];
    for (const unit of units) {
      if (filter.rarity !== null && unit.rarity !== filter.rarity) continue;
      const shown = bestForm(unit, query);
      if (!shown) continue;
      unit.shown = shown;
      results.push(unit);
    }
    const compare = SORTS[filter.sort][1];
    results.sort((a, b) => compare(a, b) || a.id - b.id);
    drawn = 0;
    $("#unit-status").textContent = results.length
      ? `${results.length} cat${results.length === 1 ? "" : "s"}, shown at level ${LIST_LEVEL} with all treasures`
      : "No cats match. Try another name, or fewer filters.";
    $("#unit-grid").replaceChildren();
    drawMore();
  }

  function drawMore() {
    $("#unit-grid").append(...results.slice(drawn, drawn + PAGE).map(makeCard));
    drawn = Math.min(drawn + PAGE, results.length);
    $("#unit-more").hidden = drawn >= results.length;
  }

  function makeCard({ id, rarity, shown }) {
    const { stats } = shown;
    const card = el("a", `unit-card ${RARITY_CLASS[rarity]}`);
    card.href = `#stats/cat-${id}`;
    card.addEventListener("click", (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return; // opening a new browser tab
      nextForm = shown.index;
      cameFromList = true;
    });
    const main = el("div", "unit-main");
    const tags = el("div", "unit-tags");
    const dots = el("span", "trait-dots");
    dots.append(...stats.traits.map((t) => el("i", traitClass(t))));
    if (stats.traits.length) {
      dots.title = stats.traits.join(", ");
      dots.setAttribute("role", "img");
      dots.setAttribute("aria-label", `Targets ${stats.traits.join(", ")}`);
    }
    tags.append(rarityTag(rarity));
    const badge = rankBadge(id);
    if (badge) tags.append(badge);
    tags.append(dots);
    main.append(el("h3", "", shown.name), tags);
    const numbers = el("dl", "unit-numbers");
    for (const [label, value] of [["HP", stats.hp], ["DPS", stats.dps], ["Range", stats.range]]) {
      const pair = el("div");
      pair.append(el("dt", "label", label), el("dd", "", whole(value)));
      numbers.append(pair);
    }
    card.append(makeIcon(formOf(id, shown.index).icon, shown.name), main, numbers);
    return card;
  }

  /** Fill in the filter buttons. */
  function setupList() {
    const press = (node, on) => node.setAttribute("aria-pressed", on);
    const rarityButtons = [["All", null], ...CatStats.RARITIES.map((name, i) => [name, i])].map(([name, rarity]) => {
      const pill = button("", name, () => {
        filter.rarity = rarity;
        rarityButtons.forEach((other) => press(other, other === pill));
        refresh();
      });
      press(pill, rarity === null);
      return pill;
    });
    $("#unit-rarity").append(...rarityButtons);

    const chipsFor = (names, chosen, classOf) => names.map((name) => {
      const node = button(`filter-chip ${classOf(name)}`, name, () => {
        if (!chosen.delete(name)) chosen.add(name);
        press(node, chosen.has(name));
        refresh();
      });
      press(node, false);
      return node;
    });
    const traitChips = chipsFor(TRAIT_ORDER, filter.traits, (name) => `trait ${traitClass(name)}`);
    const abilityChips = chipsFor(Object.keys(ABILITIES), filter.abilities, () => "");
    $("#unit-traits").append(...traitChips);
    $("#unit-abilities").append(...abilityChips);

    $("#unit-sort").append(...Object.entries(SORTS).map(([key, [name]]) => {
      const option = el("option", "", name);
      option.value = key;
      return option;
    }));
    $("#unit-sort").addEventListener("change", (e) => { filter.sort = e.target.value; refresh(); });
    $("#unit-search").addEventListener("input", (e) => { filter.query = e.target.value; refresh(); });
    $("#unit-filters").addEventListener("submit", (e) => e.preventDefault());
    $("#unit-clear").addEventListener("click", () => {
      filter.query = $("#unit-search").value = "";
      filter.traits.clear();
      filter.abilities.clear();
      [...traitChips, ...abilityChips].forEach((node) => press(node, false));
      rarityButtons[0].click(); // also redraws
    });
    $("#unit-filters-toggle").addEventListener("click", (e) => { // phones only
      const form = $("#unit-filters");
      const from = form.offsetHeight;
      e.currentTarget.setAttribute("aria-expanded", form.classList.toggle("open"));
      if (reducedMotion.matches) return;
      form.animate([{ height: `${from}px`, overflow: "hidden" }, { height: `${form.offsetHeight}px`, overflow: "hidden" }], { duration: 220, easing: "ease-out" });
    });
    $("#unit-compare").addEventListener("click", () => { cameFromList = true; location.hash = "#stats/compare"; });
    $("#unit-more").addEventListener("click", drawMore);
    // Add the next cards a little before the end of the list is reached.
    new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !$("#unit-more").hidden) drawMore();
    }, { rootMargin: "600px" }).observe($("#unit-more"));
  }

  /* ===== Addresses ===== */
  let cameFromList = false; // then closing the sheet is the same as going Back

  async function route() {
    drawer.close();
    if (currentView !== "stats") return sheet.close();
    if (!data) {
      $("#unit-status").textContent = "Loading the cat stats…";
      $("#unit-grid").replaceChildren(...Array.from({ length: 12 }, () => el("i", "skeleton unit-skeleton")));
      try {
        await load();
      } catch (error) {
        console.error(error);
        $("#unit-status").textContent = "";
        $("#unit-grid").replaceChildren(failed(route));
        return;
      }
      if (currentView !== "stats") return; // moved on while it was loading
    }
    if (!results.length && !drawn) refresh();
    const [, kind, first, second] = location.hash.match(/^#stats\/(cat|compare)(?:-(\d+))?(?:-(\d+))?$/) ?? [];
    if (kind === "compare") return showCompare(Number(first), Number(second));
    if (kind === "cat" && data.cats[Number(first)]) return showCat(Number(first));
    sheet.close();
    if (kind) $("#unit-status").textContent = `There is no cat with ID ${first} in the English game.`;
  }

  sheet.addEventListener("close", () => {
    const onList = !location.hash.startsWith("#stats/");
    if (onList) return; // closed because the address changed
    if (cameFromList) history.back();
    else history.replaceState(null, "", "#stats");
    cameFromList = false;
  });
  closeOnOutsideTap(sheet);
  closeOnOutsideTap(drawer);
  setupList();
  addEventListener("hashchange", route); // app.js listens first, so currentView is already right
  addEventListener("DOMContentLoaded", route);
  // "Find on Banners" needs the banner data, which can arrive after a deep link has opened a cat.
  document.addEventListener("banners-changed", () => {
    const id = Number(location.hash.match(/^#stats\/cat-(\d+)$/)?.[1]);
    const actions = sheet.open && id && state.cats[id] && $(".actions", sheet);
    if (actions && !$(".primary", actions)) actions.prepend(bannersButton(id));
  });

  return { peek };
})();
