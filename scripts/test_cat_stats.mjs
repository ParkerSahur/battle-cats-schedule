// Checks cat-stats-engine.js together with data/cat-stats.json. Run with: node scripts/test_cat_stats.mjs
//
// The expected numbers were not worked out by our own code: they were printed by battlecatsinfo's
// unit.mjs (commit 58c2e39) with every treasure. If the game rebalances one of these cats, the
// weekly update changes its raw stats and its line here needs new numbers.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const { getForm, compute, maxTalents, levelMultiplier } = createRequire(import.meta.url)("../cat-stats-engine.js");
const file = new URL("../data/cat-stats.json", import.meta.url);
const data = JSON.parse(readFileSync(file, "utf8"));
const gacha = JSON.parse(readFileSync(new URL("../data/gacha.json", import.meta.url), "utf8"));

const close = (actual, expected, what) =>
  assert.ok(Math.abs(actual - expected) < 0.001, `${what}: got ${actual}, expected ${expected}`);
const names = (list) => list.map((item) => item.name);

// ---------- well-known cats ----------

// lv: { level: [HP, damage of each hit, DPS] }
const KNOWN = [
  { id: 2, form: 2, name: "Eraser Cat", rarity: 0, range: 110, cost: 150, recharge: 2, target: "Area",
    lv: { 30: [10200, [67], 30], 50: [16200, [107], 47.910] } },
  { id: 26, form: 2, name: "Awakened Bahamut Cat", rarity: 1, range: 200, cost: 4500, recharge: 97.867, target: "Area",
    lv: { 30: [25500, [85000, 3400, 5100], 30161.290], 50: [33000, [110000, 4400, 6600], 39032.258] } },
  { id: 42, form: 1, name: "Paris Cat", rarity: 2, range: 350, cost: 900, recharge: 2.2, target: "Area",
    lv: { 30: [9860, [4250], 1011.905], 50: [15660, [6750], 1607.143] } },
  { id: 42, form: 2, name: "Cyborg Cat", rarity: 2, range: 350, cost: 900, recharge: 2.2, target: "Area",
    lv: { 30: [9860, [5440], 1295.238], 50: [15660, [8640], 2057.143] } },
  { id: 33, form: 2, name: "Can Can Cat", rarity: 3, range: 220, cost: 675, recharge: 12.533, target: "Single",
    lv: { 30: [38250, [38250], 5884.615], 50: [60750, [60750], 9346.154] } },
  { id: 544, form: 0, name: "Kasli the Bane", rarity: 4, range: 400, cost: 4800, recharge: 124.533, target: "Area",
    area: ["Long Distance", 275, 675],
    lv: { 30: [49300, [17000], 2982.456], 50: [78300, [27000], 4736.842] } },
  { id: 260, form: 0, name: "Radiant Aphrodite", rarity: 4, range: 600, cost: 4500, recharge: 131.2, target: "Area",
    area: ["Long Distance", 450, 850],
    lv: { 30: [33150, [30600], 2557.103], 50: [52650, [48600], 4061.281] } },
  { id: 138, form: 3, name: "Ultra Kasa Jizo", rarity: 4, range: 320, cost: 750, recharge: 3.867, target: "Area",
    area: ["Omni Strike", -200, 350],
    lv: { 30: [18700, [6800], 2081.633], 50: [29700, [10800], 3306.122] } },
];

for (const cat of KNOWN) {
  for (const [level, [hp, hits, dps]] of Object.entries(cat.lv)) {
    test(`${cat.name} Lv ${level}: ${hp} HP, ${hits.join(" + ")} damage, ${dps} DPS`, () => {
      const form = getForm(data, cat.id, cat.form);
      const stats = compute(form, { level: Number(level) });
      assert.equal(stats.name, cat.name);
      assert.equal(form.rarity, cat.rarity);
      assert.equal(stats.hp, hp);
      assert.deepEqual(stats.hits.map((hit) => hit.damage), hits);
      assert.equal(stats.atk, hits.reduce((sum, damage) => sum + damage, 0));
      close(stats.dps, dps, "dps");
      assert.equal(stats.range, cat.range);
      assert.equal(stats.cost, cat.cost);
      close(stats.rechargeSec, cat.recharge, "recharge");
      assert.equal(stats.targetType, cat.target);
      const area = stats.effectiveRange;
      assert.deepEqual(area && [area.type, area.min, area.max], cat.area ?? null);
    });
  }
}

// ---------- abilities, treasures and talents ----------

test("Kasli the Bane: abilities, traits and immunities in English", () => {
  const stats = compute(getForm(data, 544, 0));
  assert.deepEqual(stats.abilities.map((a) => `${a.name}: ${a.text}`), [
    "Curse: 100% chance for 5.4s (4.5s vs Relic, Traitless, Aku)",
    "Surge: 100% chance, Lv 2, range 400~700, lasts 1.33s",
  ]);
  assert.deepEqual(stats.immunities, ["Waves", "Surges", "Weaken", "Warp", "Curse"]);
  assert.equal(stats.traits.length, 10);
});

test("without treasures: HP and attack are 2.5 times lower, and recharge is 3 seconds longer", () => {
  const form = getForm(data, 33, 2);
  const stats = compute(form, { level: 30, allTreasures: false });
  assert.deepEqual([stats.hp, stats.atk], [15300, 15300]);
  close(stats.rechargeSec, 15.533, "recharge");
});

test("talents: Can Can Cat with everything maxed", () => {
  const form = getForm(data, 33, 2);
  const before = JSON.stringify(form);
  const stats = compute(form, { level: 30, talents: maxTalents(form) });
  assert.deepEqual([stats.hp, stats.atk, stats.speed], [45900, 45900, 21]);
  assert.deepEqual(stats.traits, ["Red", "Alien"]);
  assert.deepEqual(names(stats.abilities), ["Slow", "Extra Money"]);
  assert.equal(JSON.stringify(form), before, "the loaded data must not change");
});

test("talents: half-way levels, Ultra Talents, and none before the True Form", () => {
  const form = getForm(data, 260, 2);
  assert.equal(Object.keys(maxTalents(form)).length, 7);
  assert.equal(Object.keys(maxTalents(form, { ultra: false })).length, 5);
  const slow = compute(form, { talents: { 3: 1 } });       // level 1 of Slow: 39 frames, 46 with treasures
  assert.match(slow.abilities.find((a) => a.name === "Slow").text, /^40% chance for 1\.53s$/);
  assert.equal(compute(getForm(data, 260, 0), { talents: { 3: 10 } }).abilities.length, 1);
});

test("levels: growth slows down, and out-of-range levels are moved to the nearest end", () => {
  const curve = data.curves[2];                             // most Ubers: 20% to 60, 10% to 80, then 5%
  for (const [level, expected] of [[1, 1], [30, 6.8], [60, 12.8], [80, 14.8], [90, 15.3]]) {
    close(levelMultiplier(curve, level), expected, `Lv ${level}`);
  }
  const form = getForm(data, 26, 2);
  assert.equal(compute(form, { level: 999 }).level, 50);
  assert.equal(compute(form, { level: 0 }).level, 1);
});

// ---------- the whole file ----------

test("every cat in gacha.json has a stat sheet with the same name and rarity", () => {
  for (const [id, cat] of Object.entries(gacha.cats)) {
    assert.equal(getForm(data, id)?.n, cat.name, `cat ${id}`);
    assert.equal(data.cats[id].rarity, cat.rarity, `cat ${id}`);
  }
});

test("every form can be worked out, and nothing is unnamed or unknown", () => {
  for (const [id, cat] of Object.entries(data.cats)) {
    cat.forms.forEach((_, i) => {
      const form = getForm(data, id, i);
      const stats = compute(form, { level: cat.max, talents: maxTalents(form) });
      const where = `cat ${id} form ${i}`;
      assert.ok(stats.name && !/[\u3040-\u9fff]/.test(stats.name), `${where}: name "${stats.name}"`);
      assert.ok(stats.hp > 0 && Number.isFinite(stats.dps), where);
      assert.ok(!/NaN|undefined|null|Ability \d|Talent \d/.test(JSON.stringify([stats.abilities, stats.talents])), where);
      for (const ability of stats.abilities) {
        if (ability.spiritId) assert.match(data.cats[ability.spiritId].forms[0].n, /Spirit/, where);
      }
    });
  }
});

const forms = Object.values(data.cats).reduce((sum, cat) => sum + cat.forms.length, 0);
console.log(`cat-stats.json: ${Object.keys(data.cats).length} cats, ${forms} forms, ${(statSync(file).size / 1024).toFixed(1)} KB`);

test("short labels for the ability chips", () => {
  const short = (id, form, options) => compute(getForm(data, id, form), options).abilities.map((a) => a.short);
  const all = new Set();
  for (const id in data.cats) data.cats[id].forms.forEach((_, i) => {
    const talents = maxTalents(getForm(data, id, i));
    for (const options of [{}, { talents }]) short(id, i, options).forEach((s) => all.add(s));
  });
  for (const label of all) assert.doesNotMatch(label, /undefined|NaN|null/);
  assert.ok(all.has("Lv.1 Surge 30% (400–700)"));
  assert.ok(all.has("Critical Hit 2%"));
  // Without treasures there is one time for every trait, not a range.
  assert.ok(short(35, 2, { allTreasures: false }).every((s) => !/\d–\d.*s\)/.test(s)));
});

test("the Uber ranking: every place once, and each one a different Uber", () => {
  const { ranking } = JSON.parse(readFileSync(new URL("../data/uber-ranking.json", import.meta.url), "utf8"));
  assert.deepEqual(ranking.map((r) => r.rank), ranking.map((_, i) => i + 1));
  const known = ranking.filter((r) => r.id);
  assert.equal(new Set(known.map((r) => r.id)).size, known.length);
  for (const { id, name } of known) {
    assert.equal(data.cats[id].rarity, 4, name);
    assert.equal(data.cats[id].forms[0].n, name);
  }
  // Seen in the video itself.
  assert.equal(ranking[226].name, "Rin Tohsaka");
  assert.match(ranking[210].name, /Twinstars/);
});
