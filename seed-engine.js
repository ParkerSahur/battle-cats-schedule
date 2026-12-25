/* Seed Tracker maths: works out which cats a seed will give, with no page code in here.
 *
 * The rules follow godfat's battle-cats-rolls (Apache-2.0), files gacha.rb and gacha_pool.rb:
 * https://gitlab.com/godfat/battle-cats-rolls
 *
 * The idea: one seed makes one endless list of numbers, s[0], s[1], s[2]...
 *   - A normal roll uses two of them: the first picks the rarity, the second picks the cat.
 *     1A uses s[0] and s[1], 1B uses s[1] and s[2], 2A uses s[2] and s[3], and so on.
 *   - Rolling the same Rare twice in a row makes the game pick again, which uses one extra
 *     number. That odd number out is what moves you to the other track.
 *   - A guaranteed Uber uses only one number, so it also moves you to the other track.
 * So a place in the list, `pos`, is all we need: 1A = 0, 1B = 1, 2A = 2, 2B = 3...
 *
 * Load with a <script> tag (or importScripts in a worker), then use SeedEngine.generateTrack(...).
 */
(function (root) {
  "use strict";

  const RATE_BASE = 10000;
  const GUARANTEED_DRAWS = 11; // 10 normal rolls, then a guaranteed Uber
  const STEP_UP_DRAWS = 15;    // 3 + 5 + 7: 14 normal rolls, then a guaranteed Uber
  const NO_CAT = -1;           // the rarity was rolled, but the banner has no cat of that rarity

  /** The game's random number generator (Xorshift32). `>>> 0` keeps it an unsigned 32-bit number. */
  function advanceSeed(seed) {
    seed = (seed ^ (seed << 13)) >>> 0;
    seed = (seed ^ (seed >>> 17)) >>> 0;
    seed = (seed ^ (seed << 15)) >>> 0;
    return seed;
  }

  /** Turn a number from the list into a rarity. */
  function rarityOf(raritySeed, rates) {
    const score = raritySeed % RATE_BASE;
    if (score < rates.rare) return "rare";
    if (score < rates.rare + rates.super) return "super";
    if (score < rates.rare + rates.super + rates.uber) return "uber";
    return "legend";
  }

  /**
   * Pick again after a duplicate Rare: remove the cat that was picked, then choose from the rest.
   * A cat listed twice in the pool can come up again, so this may take more than one step.
   * Returns { catId, steps, seed }, or null if the pool holds no other cat.
   */
  function rerollRare(pool, slot, seed) {
    const catId = pool[slot];
    const rest = Array.from(pool);
    for (let steps = 1; rest.length > 1; steps++) {
      rest.splice(slot, 1);
      seed = advanceSeed(seed);
      slot = seed % rest.length;
      if (rest[slot] !== catId) return { catId: rest[slot], steps, seed };
    }
    return null;
  }

  const slotOf = (pos) => (pos >> 1) + 1;
  const trackOf = (pos) => (pos & 1 ? "B" : "A");
  const labelOf = (pos, isReroll) => slotOf(pos) + trackOf(pos) + (isReroll ? "R" : "");

  function hasPools(banner) {
    return !!(banner.rates && banner.pools) && Object.values(banner.pools).some((pool) => pool.length);
  }

  /**
   * Everything that can be rolled on one banner from one seed.
   * A "roll" is { pos, rarity, catId, steps, end }. `end` is the pos of the next roll.
   */
  function makeRoller(seed, banner) {
    const { rates, pools } = banner;
    const seeds = [];
    const natural = [];
    const rerolls = [];

    /** s[index], working the list out only as far as needed. */
    function seedAt(index) {
      while (seeds.length <= index) {
        seeds.push(advanceSeed(seeds.length ? seeds[seeds.length - 1] : seed));
      }
      return seeds[index];
    }

    /** The cat at a place when it is not a duplicate. */
    function rollAt(pos) {
      if (!natural[pos]) {
        const rarity = rarityOf(seedAt(pos), rates);
        const pool = pools[rarity];
        const catId = pool.length ? pool[seedAt(pos + 1) % pool.length] : NO_CAT;
        natural[pos] = { pos, rarity, catId, steps: 0, end: pos + 2 };
      }
      return natural[pos];
    }

    /** The cat at a place when it IS a duplicate Rare, or null if it cannot be picked again. */
    function rerollAt(pos) {
      if (rerolls[pos] === undefined) {
        const slotSeed = seedAt(pos + 1);
        const again = rerollRare(pools.rare, slotSeed % pools.rare.length, slotSeed);
        rerolls[pos] = again &&
          { pos, rarity: "rare", catId: again.catId, steps: again.steps, end: pos + 2 + again.steps };
      }
      return rerolls[pos];
    }

    /** What you really get at a place when the cat before it was `lastCatId`. */
    function arriveAt(pos, lastCatId) {
      const roll = rollAt(pos);
      const isDuplicate = roll.rarity === "rare" && roll.catId === lastCatId && roll.catId > 0;
      return (isDuplicate && rerollAt(pos)) || roll;
    }

    /** The roll that comes after this one. */
    const after = (roll) => arriveAt(roll.end, roll.catId);

    /** The guaranteed Uber of a multi-draw that starts with `roll`. */
    function guaranteedFrom(roll, draws) {
      let last = roll;
      for (let i = 2; i < draws; i++) last = after(last); // `roll` itself was draw 1
      const pool = pools.uber;
      const catId = pool.length ? pool[seedAt(last.end) % pool.length] : NO_CAT;
      return { pos: roll.pos, rarity: "uber", catId, steps: 0, end: last.end + 1 };
    }

    return { seedAt, rollAt, rerollAt, arriveAt, after, guaranteedFrom };
  }

  /** Which multi-draws to show for a banner. */
  function multiDraws(banner, options) {
    return {
      guaranteed: banner.guaranteed || options.simulateGuaranteed ? GUARANTEED_DRAWS : 0,
      stepUp: banner.step_up ? STEP_UP_DRAWS : 0,
    };
  }

  /**
   * Track A and Track B for a banner.
   *
   *   seed      1 to 4294967295
   *   banner    an entry from gacha.json (needs `rates` and `pools`)
   *   cats      the `cats` part of gacha.json, for the names
   *   options   slots (100), lastCatId (0 = unknown), simulateGuaranteed (false)
   *
   * Returns { seed, slots, a: [...], b: [...] }, or null when the seed or the banner's pools are missing.
   * a[0] is 1A. Each cell looks like this:
   *
   *   { label: "2A", slot, track, raritySeed, slotSeed, rarity, catId, name,
   *     next,                    where you land: { label: "3A", slot, track, isReroll }
   *     nextSeed, nextLastCatId, pass these back in as seed and lastCatId after rolling this cell
   *     guaranteed, stepUp,      the guaranteed Uber if a multi-draw STARTS here, or null (same fields)
   *     reroll }                 what you get instead if the cat before was the same Rare, or null.
   *                              Same fields, plus `steps`. This is where a track switch shows up,
   *                              such as label "2AR" with next.label "3B".
   */
  function generateTrack(seed, banner, cats = {}, options = {}) {
    seed = seed >>> 0;
    if (!seed || !hasPools(banner)) return null;
    const { slots = 100, lastCatId = 0 } = options;
    const draws = multiDraws(banner, options);
    const roller = makeRoller(seed, banner);
    const size = slots * 2;

    // Duplicates come from the cell above in the same track, or from a track switch landing here.
    const duplicateAt = new Array(size).fill(false);
    const isReroll = (roll) => roll.steps > 0;
    if (size && isReroll(roller.arriveAt(0, lastCatId))) duplicateAt[0] = true;
    for (let pos = 0; pos < size; pos++) {
      const rolls = [roller.rollAt(pos)];
      if (duplicateAt[pos]) rolls.push(roller.rerollAt(pos));
      for (const roll of rolls) {
        const next = roller.after(roll);
        if (next.pos < size && isReroll(next)) duplicateAt[next.pos] = true;
      }
    }

    function describe(roll, next) {
      return {
        label: labelOf(roll.pos, isReroll(roll)),
        slot: slotOf(roll.pos),
        track: trackOf(roll.pos),
        rarity: roll.rarity,
        catId: roll.catId,
        name: cats[roll.catId]?.name ?? (roll.catId === NO_CAT ? "N/A" : `Cat ${roll.catId}`),
        next: {
          label: labelOf(next.pos, isReroll(next)),
          slot: slotOf(next.pos),
          track: trackOf(next.pos),
          isReroll: isReroll(next),
        },
        nextSeed: roller.seedAt(roll.end - 1),
        nextLastCatId: Math.max(0, roll.catId),
      };
    }

    function multi(roll, count, suffix) {
      if (!count) return null;
      const uber = roller.guaranteedFrom(roll, count);
      return { ...describe(uber, roller.after(uber)), label: labelOf(roll.pos, isReroll(roll)) + suffix, draws: count };
    }

    const withMulti = (roll) => ({
      ...describe(roll, roller.after(roll)),
      guaranteed: multi(roll, draws.guaranteed, "G"),
      stepUp: multi(roll, draws.stepUp, "S"),
    });

    const track = { seed, slots, a: [], b: [] };
    for (let pos = 0; pos < size; pos++) {
      const again = duplicateAt[pos] ? roller.rerollAt(pos) : null;
      (pos & 1 ? track.b : track.a).push({
        ...withMulti(roller.rollAt(pos)),
        raritySeed: roller.seedAt(pos),
        slotSeed: roller.seedAt(pos + 1),
        reroll: again && { ...withMulti(again), steps: again.steps },
      });
    }
    return track;
  }

  /** Labels of every cell you can really land on by starting at 1A and staying on this banner. */
  function directLabels(track, startLabel) {
    const seen = new Set();
    const queue = [startLabel];
    while (queue.length) {
      const label = queue.pop();
      const slot = parseInt(label, 10);
      if (seen.has(label) || slot > track.slots) continue;
      seen.add(label);
      const cell = track[label.includes("A") ? "a" : "b"][slot - 1];
      const roll = label.endsWith("R") ? cell.reroll : cell;
      for (const way of [roll, roll.guaranteed, roll.stepUp]) if (way) queue.push(way.next.label);
    }
    return seen;
  }

  const hasCat = (banner, catId) =>
    !!banner.pools && Object.values(banner.pools).some((pool) => pool.includes(catId));

  /**
   * Where a cat turns up on each banner.
   *
   * Takes the same options as generateTrack; `slots` is how far to look.
   * Without a seed (null or 0) it lists every banner with the cat in its pool, in the order given.
   *
   * Returns [{ banner, soonest, appearances }], soonest first. Each appearance:
   *   type     "normal", "reroll" (only after a duplicate Rare), "guaranteed" or "stepUp"
   *   from     the cell to roll, or to start the multi-draw on
   *   to       the cell you land on afterwards
   *   rolls    how many draws from slot 1 until you hold the cat, ignoring which track you are on
   *   direct   true if you can get there from 1A using only this banner. When false, you must
   *            switch track first, for example with a duplicate Rare on another banner
   *   text     a ready-made description
   *   nextSeed, nextLastCatId   as in generateTrack
   */
  function findCatAcrossBanners(catId, seed, banners, cats = {}, options = {}) {
    catId = Number(catId);
    const holders = banners.filter((banner) => hasCat(banner, catId));
    if (!seed) return holders.map((banner) => ({ banner, soonest: null, appearances: [] }));

    const results = [];
    for (const banner of holders) {
      const track = generateTrack(seed, banner, cats, options);
      if (!track || !track.slots) continue;
      const first = track.a[0];
      const startsDuplicated = first.reroll && first.catId === options.lastCatId;
      const direct = directLabels(track, startsDuplicated ? "1AR" : "1A");
      const appearances = [];

      const add = (type, way, from, rolls, text) => {
        if (way?.catId !== catId) return;
        appearances.push({
          type, from, to: way.next.label, rolls, direct: direct.has(from), text,
          nextSeed: way.nextSeed, nextLastCatId: way.nextLastCatId,
        });
      };
      for (const cell of [...track.a, ...track.b]) {
        for (const roll of [cell, cell.reroll]) {
          if (!roll) continue;
          const { label, slot, guaranteed, stepUp } = roll;
          add(roll === cell ? "normal" : "reroll", roll, label, slot, `${label} -> ${roll.next.label}`);
          add("guaranteed", guaranteed, label, slot + GUARANTEED_DRAWS - 1,
            `Guaranteed on 11-draw from ${label} -> ${guaranteed?.next.label}`);
          add("stepUp", stepUp, label, slot + STEP_UP_DRAWS - 1,
            `Guaranteed on Step-Up from ${label} -> ${stepUp?.next.label}`);
        }
      }
      if (!appearances.length) continue;
      // Same number of draws: show the one you can reach directly first.
      appearances.sort((x, y) => x.rolls - y.rolls || y.direct - x.direct);
      results.push({ banner, soonest: appearances[0], appearances });
    }
    return results.sort((x, y) =>
      x.soonest.rolls - y.soonest.rolls || y.soonest.direct - x.soonest.direct);
  }

  root.SeedEngine = { advanceSeed, rarityOf, rerollRare, generateTrack, findCatAcrossBanners };
  if (typeof module !== "undefined") module.exports = root.SeedEngine; // for the Node tests
})(typeof self !== "undefined" ? self : globalThis);
