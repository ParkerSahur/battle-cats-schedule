/* Seed Finder: finds the seed that gives the cats you rolled. Runs as a Web Worker, so the page
 * stays responsive.
 *
 *   const worker = new Worker("seed-seeker-worker.js");
 *   worker.postMessage({ rates, pools, rolls: [catId, ...7 to 10 of them], part: 0, parts: 1 });
 *
 * There are two ways to say where to look:
 *   part, parts          search every seed, or one share of them. For four workers, send parts: 4
 *                        and part: 0, 1, 2, 3. This is the fast way.
 *   startSeed, endSeed   test each seed in this range, both ends included. Good for a small range,
 *                        but far slower than the above for all 4294967295 seeds.
 * To cancel, call worker.terminate().
 *
 * It sends back:
 *   { type: "progress", scanned, total }
 *   { type: "match", match }      as soon as one is found
 *   { type: "done", matches }     all of them, once the search is finished
 *   { type: "error", message }
 *
 * A match is { startSeed, currentSeed, lastCatId, startLastCatId }:
 *   currentSeed + lastCatId       put these in the tracker to see your NEXT rolls
 *   startSeed + startLastCatId    put these in the tracker to see the rolls you entered from 1A.
 *                                 startLastCatId is 0 unless your first cat only fits as a duplicate
 *                                 Rare; then it is the cat you must have rolled just before.
 *                                 Prefer matches where it is 0, as godfat's Seeker does.
 *
 * The rolls must be single rolls in order, without a guaranteed Uber at the end of a multi-draw.
 * Same method as Seeker-VampireFlower.c in https://gitlab.com/godfat/battle-cats-rolls
 */
"use strict";

const isWorker = typeof importScripts === "function";
if (isWorker) importScripts("seed-engine.js");
const { rerollRare } = isWorker ? self.SeedEngine : require("./seed-engine.js");

const MIN_ROLLS = 7;
const MAX_ROLLS = 10;
const RATE_BASE = 10000;
const ALL = 2 ** 32;
const CHUNK = 1 << 22; // candidates between progress messages, well under a second of work

/** Undo the random number generator, `steps` times. */
function retreat(x, steps) {
  for (; steps > 0; steps--) {
    x ^= x << 15; x ^= x << 30; x ^= x >>> 17; x ^= x << 13; x ^= x << 26;
  }
  return x;
}

function findSeeds({ rates, pools, rolls, startSeed, endSeed, part = 0, parts = 1 }, onProgress, onMatch) {
  if (!Array.isArray(rolls) || rolls.length < MIN_ROLLS || rolls.length > MAX_ROLLS) {
    throw new Error(`Enter ${MIN_ROLLS} to ${MAX_ROLLS} cats, in the order you rolled them.`);
  }
  const useRange = startSeed !== undefined || endSeed !== undefined;
  if (useRange && !(Number.isInteger(startSeed) && Number.isInteger(endSeed) &&
                    startSeed >= 0 && startSeed <= endSeed && endSeed < ALL)) {
    throw new Error("The seed range must be whole numbers from 0 to 4294967295.");
  }
  if (!(Number.isInteger(part) && Number.isInteger(parts) && part >= 0 && part < parts)) {
    throw new Error("part must be a whole number from 0 to parts - 1.");
  }

  // For each cat rolled: its pool, and the band of rarity scores (0 to 9999) that leads there.
  const order = ["rare", "super", "uber", "legend"];
  const upTo = [rates.rare, rates.rare + rates.super, rates.rare + rates.super + rates.uber, RATE_BASE];
  const wanted = rolls.map((catId) => {
    const r = order.findIndex((name) => pools[name].includes(catId));
    if (r < 0) throw new Error(`Cat ${catId} is not on this banner.`);
    const pool = Int32Array.from(pools[order[r]]);
    return { catId, isRare: r === 0, pool, hasRepeats: new Set(pool).size < pool.length, low: r ? upTo[r - 1] : 0, high: upTo[r] };
  });
  const first = wanted[0];

  // In the code below `x` is a 32-bit number from the generator, and `x >>> 0` reads it as unsigned.
  // `size >>> 0` looks pointless, but tells the browser it can use fast whole-number maths.

  /** Do the cats from number `from` on match, when `x` is the seed before them?
   *  Returns the seed after the last cat, or 0 at the first mismatch. */
  function matchFrom(from, x) {
    for (let i = from; i < wanted.length; i++) {
      const { catId, isRare, pool, hasRepeats, low, high } = wanted[i];
      x ^= x << 13; x ^= x >>> 17; x ^= x << 15;
      const score = (x >>> 0) % RATE_BASE;
      if (score < low || score >= high) return 0;
      x ^= x << 13; x ^= x >>> 17; x ^= x << 15;
      const slot = (x >>> 0) % (pool.length >>> 0);
      let got = pool[slot];
      if (isRare && i > 0 && got === wanted[i - 1].catId) { // duplicate Rare: the game picks again
        if (hasRepeats) {
          const again = rerollRare(pool, slot, x >>> 0);
          if (again) {
            got = again.catId;
            x = again.seed | 0;
          }
        } else if (pool.length > 1) { // the usual case, without copying the pool: far quicker
          x ^= x << 13; x ^= x >>> 17; x ^= x << 15;
          const other = (x >>> 0) % ((pool.length - 1) >>> 0);
          got = pool[other >= slot ? other + 1 : other]; // step over the removed cat
        }
      }
      if (got !== catId) return 0;
    }
    return x >>> 0;
  }

  const matches = [];
  function keep(start, currentSeed, startLastCatId) {
    if (!start || matches.some((m) => m.startSeed === start)) return; // 0 is not a real seed
    const match = { startSeed: start, currentSeed, lastCatId: rolls[rolls.length - 1], startLastCatId };
    matches.push(match);
    if (onMatch) onMatch(match);
  }

  /** Full check of one starting seed. */
  function tryStart(start) {
    const plain = matchFrom(0, start);
    if (plain) return keep(start >>> 0, plain, 0);
    if (!first.isRare) return;
    // Maybe the first cat was itself a duplicate, so the game picked again.
    const { pool, catId, high } = first;
    let x = start;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 15;
    if ((x >>> 0) % RATE_BASE >= high) return;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 15;
    const slot = (x >>> 0) % (pool.length >>> 0);
    if (pool[slot] === catId) return;
    const again = rerollRare(pool, slot, x >>> 0);
    if (!again || again.catId !== catId) return;
    const end = matchFrom(1, again.seed | 0);
    if (end) keep(start >>> 0, end, pool[slot]);
  }

  /*
   * A sweep visits every number v from `begin` to `end` where v % every === remainder.
   * `depth` says what v is: 0 = the starting seed, 1 = the number that picked the first cat's rarity,
   * 2 = the one that picked the cat, 3 = the one that picked it again after a duplicate.
   * The generator can be run backwards, so any of these leads back to one starting seed.
   */
  const sweeps = [];
  const slots = [...first.pool.keys()].filter((i) => first.pool[i] === first.catId);
  const size = first.pool.length;
  let begin = Math.floor((ALL / parts) * part);
  let end = Math.floor((ALL / parts) * (part + 1)) - 1;

  if (useRange) {
    [begin, end] = [startSeed, endSeed];
    sweeps.push({ every: 1, remainder: 0, depth: 0 });
  } else if (first.isRare && first.hasRepeats) {
    sweeps.push({ every: 1, remainder: 0, depth: 0 }); // no shortcut for these very rare banners
  } else if (!first.isRare && (first.high - first.low) / RATE_BASE < slots.length / size) {
    for (let score = first.low; score < first.high; score++) {
      sweeps.push({ every: RATE_BASE, remainder: score, depth: 1 });
    }
  } else {
    for (const slot of slots) sweeps.push({ every: size, remainder: slot, depth: 2 });
    if (first.isRare && size > 1) {
      // Picking again happens with one cat removed, which can move ours down one place.
      for (const slot of [slots[0], slots[0] - 1]) {
        if (slot >= 0 && slot < size - 1) sweeps.push({ every: size - 1, remainder: slot, depth: 3 });
      }
    }
  }
  for (const sweep of sweeps) {
    const { every, remainder } = sweep;
    sweep.from = begin + ((remainder - (begin % every) + every) % every);
    sweep.count = sweep.from > end ? 0 : Math.floor((end - sweep.from) / every) + 1;
  }
  const total = sweeps.reduce((sum, sweep) => sum + sweep.count, 0);

  let scanned = 0;
  let reported = 0;
  for (const { every, depth, from, count } of sweeps) {
    for (let done = 0; done < count;) {
      const batch = Math.min(CHUNK, count - done);
      let v = (from + done * every) | 0;
      if (depth < 2) {
        for (let k = 0; k < batch; k++, v = (v + every) | 0) tryStart(retreat(v, depth));
      } else {
        // The first cat is already right, so go straight to the second and work back only if all fit.
        for (let k = 0; k < batch; k++, v = (v + every) | 0) {
          if (matchFrom(1, v)) tryStart(retreat(v, depth));
        }
      }
      done += batch;
      scanned += batch;
      if (onProgress && (scanned - reported >= CHUNK || scanned === total)) {
        reported = scanned;
        onProgress(scanned, total);
      }
    }
  }
  return matches;
}

if (isWorker) {
  self.onmessage = ({ data }) => {
    try {
      const matches = findSeeds(data,
        (scanned, total) => self.postMessage({ type: "progress", scanned, total }),
        (match) => self.postMessage({ type: "match", match }));
      self.postMessage({ type: "done", matches });
    } catch (err) {
      self.postMessage({ type: "error", message: err.message });
    }
  };
} else {
  module.exports = { findSeeds };
}
