// Checks seed-engine.js and seed-seeker-worker.js. Run with: node scripts/test_seed_engine.mjs
//
// The banners are made up, so new data never breaks these tests. The expected answers were not
// worked out by our own code: they were printed by godfat's Ruby (gacha.rb, commit c6b81f2) for the
// same made-up banners.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { advanceSeed, rerollRare, generateTrack, findCatAcrossBanners } = require("../seed-engine.js");
const { findSeeds } = require("../seed-seeker-worker.js");

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const cats = Object.fromEntries([
  ...range(1, 6).map((i) => [i, { name: `Rare ${i}`, rarity: 2 }]),
  ...range(11, 14).map((i) => [i, { name: `Super ${i}`, rarity: 3 }]),
  ...range(21, 25).map((i) => [i, { name: `Uber ${i}`, rarity: 4 }]),
  [31, { name: "Legend 31", rarity: 5 }],
]);
const plain = {
  id: "plain",
  rates: { rare: 6970, super: 2500, uber: 500, legend: 30 },
  pools: { rare: [5, 2, 6, 1, 3, 4], super: [14, 11, 13, 12], uber: [23, 21, 25, 22], legend: [31] },
};
const guaranteed = { ...plain, id: "guaranteed", guaranteed: true };
const stepUp = { ...plain, id: "stepUp", step_up: true };
// Rare 1 is listed three times, so picking again can give Rare 1 again.
const repeats = {
  id: "repeats",
  rates: { rare: 7000, super: 2500, uber: 500, legend: 0 },
  pools: { rare: [1, 2, 1, 3, 1], super: [12, 11], uber: [24, 22], legend: [] },
};
// As many Rares as a real banner has.
const big = { ...plain, id: "big", pools: { ...plain.pools, rare: range(101, 125), super: range(201, 220) } };

/** Look a cell up by label, such as "8A" or "8AR". */
function cell(track, label) {
  const found = track[label.includes("A") ? "a" : "b"][parseInt(label, 10) - 1];
  return label.endsWith("R") ? found.reroll : found;
}
/** The parts worth comparing: cat, seed afterwards, and the cell you land on. */
const brief = (roll) => roll && [roll.catId, roll.nextSeed, roll.next.label];

/** Roll `count` times from a seed the slow way: one at a time, passing on only the seed and last cat. */
function rollOneByOne(seed, banner, count, lastCatId = 0) {
  const rolls = [];
  for (let i = 0; i < count; i++) {
    const first = generateTrack(seed, banner, cats, { slots: 1, lastCatId }).a[0];
    const got = first.reroll ?? first;
    rolls.push({ catId: got.catId, reroll: got !== first });
    seed = got.nextSeed;
    lastCatId = got.nextLastCatId;
  }
  return { rolls, catIds: rolls.map((r) => r.catId), seed, lastCatId };
}

// ---------- the generator ----------

test("Xorshift32 matches godfat's numbers and stays unsigned", () => {
  let seed = 1;
  const seen = Array.from({ length: 8 }, () => (seed = advanceSeed(seed)));
  assert.deepEqual(seen, [268476417, 1157628417, 1158709409, 269814307, 672445067, 2022772137, 1505329467, 56940020]);
  assert.equal(advanceSeed(4000000000), 1035070901);
  assert.equal(advanceSeed(1035070901), 2799455670);
  for (seed = 0xffffffff; seen.length < 100000;) seen.push((seed = advanceSeed(seed)));
  assert.ok(seen.every((n) => Number.isInteger(n) && n > 0 && n <= 0xffffffff));
});

// ---------- tracks ----------

test("normal rolls, and moving track after a duplicate Rare", () => {
  const track = generateTrack(1, plain, cats);
  assert.equal(track.a.length, 100);
  assert.equal(track.b.length, 100);
  assert.deepEqual(brief(cell(track, "1A")), [1, 1157628417, "2A"]);
  assert.deepEqual(brief(cell(track, "1B")), [11, 1158709409, "2B"]);
  assert.deepEqual(brief(cell(track, "7A")), [4, 3627820061, "8AR"]);
  assert.deepEqual(brief(cell(track, "8A")), [4, 1052918825, "9AR"]);
  assert.deepEqual(brief(cell(track, "8AR")), [2, 3653394186, "9B"]);
  assert.deepEqual(brief(cell(track, "9AR")), [5, 1787885, "10B"]);
  assert.equal(cell(track, "3B").reroll, null); // Rare 1 after Rare 4
  assert.equal(cell(track, "1A").name, "Rare 1");
  assert.equal(cell(track, "1A").guaranteed, null);
  assert.equal(cell(track, "1A").stepUp, null);
});

test("a track switch that lands on another duplicate (5A, 6AR, 7BR, 9A)", () => {
  const track = generateTrack(37, plain, cats);
  assert.deepEqual(brief(cell(track, "5A")), [2, 174987877, "6AR"]);
  assert.deepEqual(brief(cell(track, "6AR")), [1, 3202770682, "7BR"]);
  assert.deepEqual(brief(cell(track, "7BR")), [6, 297590742, "9A"]);
  assert.deepEqual(brief(cell(track, "8BR")), [5, 234906820, "10AR"]);
});

test("1A is a duplicate when it matches lastCatId", () => {
  const track = generateTrack(1, plain, cats, { lastCatId: 1 });
  assert.deepEqual(brief(cell(track, "1AR")), [4, 1158709409, "2BR"]);
  assert.deepEqual(brief(cell(track, "2BR")), [6, 2022772137, "4A"]);
  assert.equal(generateTrack(1, plain, cats, { lastCatId: 2 }).a[0].reroll, null);
  assert.equal(generateTrack(1, plain, cats).a[0].reroll, null);
});

test("a cat listed more than once can need several picks", () => {
  const track = generateTrack(2500000001, repeats, cats);
  assert.deepEqual([cell(track, "7AR").steps, ...brief(cell(track, "7AR"))], [1, 3, 2331226802, "8B"]);
  assert.deepEqual([cell(track, "8BR").steps, ...brief(cell(track, "8BR"))], [2, 2, 493004271, "10B"]);
  assert.equal(rerollRare([1, 1], 0, 5), null); // nothing else to pick
});

test("Guaranteed 11-draw", () => {
  const track = generateTrack(1, guaranteed, cats);
  assert.deepEqual(brief(cell(track, "1A").guaranteed), [21, 2851948785, "12A"]); // passes two duplicates
  assert.deepEqual(brief(cell(track, "9A").guaranteed), [22, 3923124515, "19B"]);
  assert.deepEqual(brief(cell(track, "9AR").guaranteed), [25, 102717402, "20A"]);
  assert.equal(cell(track, "9A").guaranteed.label, "9AG");
  assert.equal(cell(track, "9A").stepUp, null);
  assert.ok(cell(track, "100B").guaranteed, "works right up to the last slot");
  const forced = generateTrack(1, plain, cats, { simulateGuaranteed: true });
  assert.deepEqual(forced, track);
});

test("Step-Up 15-draw", () => {
  const track = generateTrack(1, stepUp, cats);
  assert.deepEqual(brief(cell(track, "1A").stepUp), [22, 1803230815, "16A"]);
  assert.deepEqual(brief(cell(track, "9A").stepUp), [21, 1906717533, "23B"]);
  assert.deepEqual(brief(cell(track, "9AR").stepUp), [22, 1401964731, "24A"]);
  assert.equal(cell(track, "9A").guaranteed, null);
});

test("nextSeed and nextLastCatId carry on exactly where any cell leaves off", () => {
  for (const banner of [plain, repeats]) {
    for (const seed of [1, 37, 2500000001]) {
      const options = { slots: 40, simulateGuaranteed: true };
      const track = generateTrack(seed, { ...banner, step_up: true }, cats, options);
      for (const spot of [...track.a, ...track.b].filter((c) => c.slot <= 20)) {
        for (const roll of [spot, spot.reroll]) {
          for (const way of roll ? [roll, roll.guaranteed, roll.stepUp] : []) {
            if (way.next.slot > 40) continue;
            const fresh = generateTrack(way.nextSeed, banner, cats, { slots: 1, lastCatId: way.nextLastCatId }).a[0];
            const target = cell(track, way.next.label);
            assert.equal((fresh.reroll ?? fresh).catId, target.catId, `${banner.id} ${seed} ${way.label}`);
            assert.equal((fresh.reroll ?? fresh).nextSeed, target.nextSeed);
          }
        }
      }
    }
  }
});

test("no tracks without a seed or without pools", () => {
  assert.equal(generateTrack(0, plain, cats), null);
  assert.equal(generateTrack(1, { ...plain, pools: { rare: [], super: [], uber: [], legend: [] } }, cats), null);
  assert.equal(generateTrack(1, { id: "old data" }, cats), null);
});

// ---------- finding a cat ----------

test("findCatAcrossBanners finds normal, guaranteed and Step-Up appearances", () => {
  const banners = [repeats, stepUp, plain, guaranteed];
  const options = { slots: 300 };
  const found = findCatAcrossBanners(21, 1, banners, cats, options);
  const byId = Object.fromEntries(found.map((f) => [f.banner.id, f]));
  assert.equal(byId.repeats, undefined, "Uber 21 is not in that pool");

  const text = (id) => byId[id].appearances.map((a) => a.text);
  assert.ok(text("guaranteed").includes("Guaranteed on 11-draw from 1A -> 12A"));
  assert.ok(text("guaranteed").includes("Guaranteed on 11-draw from 2B -> 13A"));
  assert.ok(text("stepUp").includes("Guaranteed on Step-Up from 9A -> 23B"));
  assert.ok(byId.plain.appearances.every((a) => a.type === "normal"));

  // Nothing missed and nothing invented: count them again directly from the tracks.
  for (const { banner, appearances } of found) {
    const track = generateTrack(1, banner, cats, options);
    const ways = [...track.a, ...track.b].flatMap((c) => [c, c.reroll]).filter(Boolean)
      .flatMap((r) => [r, r.guaranteed, r.stepUp]).filter((w) => w?.catId === 21);
    assert.equal(appearances.length, ways.length);
    const rolls = appearances.map((a) => a.rolls);
    assert.deepEqual(rolls, [...rolls].sort((x, y) => x - y));
  }
  const soonest = found.map((f) => f.soonest.rolls);
  assert.deepEqual(soonest, [...soonest].sort((x, y) => x - y));
  assert.deepEqual(byId.guaranteed.soonest, byId.guaranteed.appearances[0]);
});

test("findCatAcrossBanners reports duplicates and which cells you can walk to", () => {
  // From seed 37 on this banner the path is 1A 2A 3A 4A 5A 6AR 7BR 9A, so 6A and 8A are skipped.
  const at = (catId) => findCatAcrossBanners(catId, 37, [plain], cats, { slots: 9 })[0].appearances;
  const rare6 = at(6).find((a) => a.from === "7BR");
  assert.deepEqual([rare6.type, rare6.to, rare6.direct], ["reroll", "9A", true]);
  assert.equal(at(2).find((a) => a.from === "6A").direct, false);
  assert.equal(at(3).find((a) => a.from === "9A").direct, true);
  // With lastCatId = 1 the first roll is 1AR, so plain 1A cannot happen.
  const first = findCatAcrossBanners(1, 1, [plain], cats, { lastCatId: 1 })[0].appearances;
  assert.equal(first.find((a) => a.from === "1A").direct, false);
});

test("findCatAcrossBanners without a seed lists every banner that has the cat", () => {
  const list = (catId) => findCatAcrossBanners(catId, null, [repeats, stepUp, plain], cats).map((f) => f.banner.id);
  assert.deepEqual(list(22), ["repeats", "stepUp", "plain"]);
  assert.deepEqual(list(24), ["repeats"]);
  assert.deepEqual(list("31"), ["stepUp", "plain"]); // ids from JSON keys are text
  assert.deepEqual(list(999), []);
});

// ---------- finding a seed ----------

/** Search around a known seed and check exactly that seed comes back. */
function seekAround(seed, banner, count, lastCatId = 0, window = 200000) {
  const rolled = rollOneByOne(seed, banner, count, lastCatId);
  const matches = findSeeds({
    rates: banner.rates, pools: banner.pools, rolls: rolled.catIds,
    startSeed: Math.max(0, seed - window), endSeed: Math.min(0xffffffff, seed + window),
  });
  assert.deepEqual(matches, [{
    startSeed: seed, currentSeed: rolled.seed, lastCatId: rolled.lastCatId, startLastCatId: lastCatId,
  }]);
  return rolled;
}

test("seeker recovers seeds from 8 to 10 rolls, with duplicates on the way", () => {
  const ten = seekAround(1, plain, 10);
  assert.deepEqual(ten.catIds, [1, 12, 1, 14, 1, 14, 4, 2, 4, 12]); // ...7A, 8AR, 9B, 10B
  assert.equal(ten.seed, 1011060275);
  assert.equal(ten.rolls.filter((r) => r.reroll).length, 1);
  assert.equal(seekAround(37, plain, 9).rolls.filter((r) => r.reroll).length, 2);
  seekAround(4000000000, plain, 10); // above 2^31, where signed maths would go wrong
  seekAround(0xffffffff, plain, 10); // the very last seed
  seekAround(3123456789, big, 8);
});

test("seeker handles a first cat that was itself a duplicate", () => {
  const rolled = seekAround(1, plain, 10, 1);
  assert.deepEqual(rolled.catIds.slice(0, 2), [4, 6]); // 1AR, 2BR
});

test("seeker handles cats listed more than once", () => {
  const rolled = seekAround(110002141, repeats, 10); // this seed's 1A and 2A are 7B and 8BR above
  assert.deepEqual(rolled.catIds.slice(0, 3), [1, 2, 11]);
});

test("seeker finds nothing when a cat is wrong", () => {
  const { catIds } = rollOneByOne(1, plain, 10);
  const wrong = [...catIds.slice(0, 9), 11];
  assert.deepEqual(findSeeds({ ...plain, rolls: wrong, startSeed: 1, endSeed: 200000 }), []);
});

/** Search all 4294967295 seeds in four shares, as four workers would. */
function searchEverything(banner, rolls) {
  let checked = 0;
  const matches = range(0, 3).flatMap((part) => {
    let last;
    const found = findSeeds({ ...banner, rolls, part, parts: 4 }, (scanned, total) => (last = [scanned, total]));
    assert.equal(last[0], last[1], "progress ends at 100%");
    checked += last[0];
    return found;
  });
  return { matches, checked };
}

test("full search: first cat a duplicate Rare", () => {
  let seed = 3123456789;
  while (generateTrack(seed, big, cats, { slots: 1 }).a[0].rarity !== "rare") seed++;
  const lastCatId = generateTrack(seed, big, cats, { slots: 1 }).a[0].catId;
  const rolled = rollOneByOne(seed, big, 10, lastCatId);
  const { matches } = searchEverything(big, rolled.catIds);
  assert.deepEqual(matches, [{
    startSeed: seed, currentSeed: rolled.seed, lastCatId: rolled.lastCatId, startLastCatId: lastCatId,
  }]);
});

test("full search: first cat a Legend", () => {
  let seed = 3000000000;
  while (advanceSeed(seed) % 10000 < 9970) seed++;
  const rolled = rollOneByOne(seed, big, 10);
  assert.equal(rolled.catIds[0], 31);
  const { matches, checked } = searchEverything(big, rolled.catIds);
  assert.deepEqual(matches, [{
    startSeed: seed, currentSeed: rolled.seed, lastCatId: rolled.lastCatId, startLastCatId: 0,
  }]);
  assert.equal(checked, 429496 * 30); // 30 scores in every full 10000; the last part block has none
});

test("seeker rejects bad input", () => {
  const seek = (extra) => () => findSeeds({ ...plain, rolls: [1, 2, 1, 2, 1, 2, 1], startSeed: 1, endSeed: 9, ...extra });
  assert.deepEqual(seek({})(), []);
  assert.throws(seek({ rolls: [1, 2, 3] }), /7 to 10/);
  assert.throws(seek({ rolls: [1, 2, 1, 2, 1, 2, 999] }), /999 is not on this banner/);
  assert.throws(seek({ endSeed: 2 ** 32 }), /range/);
  assert.throws(seek({ startSeed: undefined, endSeed: undefined, part: 4, parts: 4 }), /part/);
});

// ---------- the real data ----------

test("data/gacha.json has what the engine needs", () => {
  const data = JSON.parse(readFileSync(new URL("../data/gacha.json", import.meta.url), "utf8"));
  const names = { 2: "rare", 3: "super", 4: "uber", 5: "legend" };
  for (const banner of [...data.banners, ...data.permanent]) {
    assert.equal(Object.values(banner.rates).reduce((a, b) => a + b), 10000, banner.id);
    for (const [name, pool] of Object.entries(banner.pools)) {
      for (const id of pool) assert.equal(names[data.cats[id]?.rarity], name, `${banner.id} cat ${id}`);
    }
    if (Object.values(banner.pools).some((pool) => pool.length)) {
      const track = generateTrack(123456789, banner, data.cats);
      assert.ok(track.a.every((c) => c.catId > 0), banner.id);
    }
  }
});
