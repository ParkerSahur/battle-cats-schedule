/* Cat Stats maths: turns the raw numbers in data/cat-stats.json into real stats, with no page code in here.
 *
 * The formulas follow battlecatsinfo (MIT), file template/js/unit.mjs:
 * https://github.com/battlecatsinfo/battlecatsinfo.github.io
 *
 * How to use it (load with a <script> tag, then):
 *   const form = CatStats.getForm(data, 26, 2);                  // cat 26, third form (they count from 0)
 *   const stats = CatStats.compute(form, { level: 50 });
 *   CatStats.compute(form, { level: 50, talents: { 27: 10 } });  // talent 27 (speed) at level 10
 *   CatStats.compute(form, { level: 60, talents: CatStats.maxTalents(form) });
 *
 * The game runs at 30 frames a second and stores times in frames. Names ending in "Sec" are seconds.
 *
 * Keys of a form in cat-stats.json. Anything that is 0 or empty is left out of the file:
 *   n name, hp, kb knockbacks, speed, range, cost (before the x1.5 below), cd recharge frames
 *   atk damage of each hit, pre frame each hit lands on, back backswing, tba time between attacks
 *   ld [start, length] of each hit's Long Distance / Omni Strike area. The length is negative for Omni
 *   type attack type (bits), trait target traits (bits), imu immunities (bits)
 *   ab abilities as [number, values...], abHits which hits use them (bits: 4 first, 2 second, 1 third)
 */
(function (root) {
  "use strict";

  const FPS = 30;
  const COST_MULTIPLIER = 1.5;      // prices are shown for Chapter 2, as everywhere else
  const TREASURE_STATS = 2.5;       // HP and attack with every treasure
  const TREASURE_TIME = 1.2;        // how much longer effects last with every treasure
  const TREASURE_RECHARGE = 90;     // frames taken off the recharge by treasures
  const RESEARCH_RECHARGE = 174;    // frames taken off by the Research upgrade at level 30: 6 x (30 - 1)
  const MIN_RECHARGE = 60;
  const TALENT_FORM = 2;            // talents work from the True Form (third) up
  const ICONS = "https://raw.githubusercontent.com/battlecatsinfo/img/master/";

  const RARITIES = ["Normal", "Special", "Rare", "Super Rare", "Uber Rare", "Legend Rare"];

  // Bit 1 is the first name, bit 2 the second, bit 4 the third...
  const TRAITS = ["Red", "Floating", "Black", "Metal", "Angel", "Alien", "Zombie", "Relic",
    "Traitless", "Eva Angel", "Witch", "Aku"];
  const IMMUNITIES = ["Waves", "Freeze", "Slow", "Knockback", "Surges", "Weaken", "Warp", "Curse",
    "Toxic", "Boss Shockwave", "Explosions", "Drain"];
  const RESISTANCES = { 18: "Weaken", 19: "Freeze", 20: "Slow", 21: "Knockback", 22: "Waves",
    24: "Warp", 30: "Curse", 52: "Toxic", 54: "Surges" };

  const AREA = 2, OMNI = 8;                                    // bits of `type`
  const TREASURE_TRAITS = 1 | 2 | 4 | 8 | 16 | 32 | 64;        // Red to Zombie: treasures help against these
  const OTHER_TRAITS = 128 | 256 | 512 | 1024 | 2048;          // Relic to Aku: they do not

  // Talents that need a target trait. The cat gains the talent list's own traits with these.
  const TARGETED_TALENTS = new Set([1, 2, 3, 4, 5, 6, 7, 8, 51, 60]);

  // Talent number: [name, what each value means]. "%", "f" (frames), "lv", or a function.
  const quarter = (v) => v / 4;
  const TALENTS = {
    1: ["Weaken", "%", "f", (v) => (v ? `to ${100 - v}% attack` : "")],
    2: ["Freeze", "%", "f"], 3: ["Slow", "%", "f"], 4: ["Attacks Only"], 5: ["Strong Against"],
    6: ["Resistant"], 7: ["Massive Damage"], 8: ["Knockback", "%"], 9: ["Warp"],
    10: ["Strengthen", (v) => `at ${100 - v}% HP`, "%"], 11: ["Survive", "%"], 12: ["Base Destroyer"],
    13: ["Critical Hit", "%"], 14: ["Zombie Killer"], 15: ["Barrier Breaker", "%"], 16: ["Extra Money"],
    17: ["Wave", "%", "lv"], 18: ["Resist Weaken", "%"], 19: ["Resist Freeze", "%"],
    20: ["Resist Slow", "%"], 21: ["Resist Knockback", "%"], 22: ["Resist Waves", "%"],
    23: ["Wave Shield"], 24: ["Resist Warp", "%"], 25: ["Cost Down", (v) => `-${v * COST_MULTIPLIER}¢`],
    26: ["Faster Recharge", (v) => `-${seconds(v)}`], 27: ["Speed Up", (v) => `+${v}`],
    29: ["Immune to Curse"], 30: ["Resist Curse", "%"], 31: ["Attack Up", "%"], 32: ["Health Up", "%"],
    33: ["Targets Red"], 34: ["Targets Floating"], 35: ["Targets Black"], 36: ["Targets Metal"],
    37: ["Targets Angel"], 38: ["Targets Alien"], 39: ["Targets Zombie"], 40: ["Targets Relic"],
    41: ["Targets Traitless"], 42: ["Targets Witch"], 43: ["Targets Eva Angel"],
    44: ["Immune to Weaken"], 45: ["Immune to Freeze"], 46: ["Immune to Slow"],
    47: ["Immune to Knockback"], 48: ["Immune to Waves"], 49: ["Immune to Warp"],
    50: ["Savage Blow", "%", (v) => `+${v}% damage`], 51: ["Dodge", "%", "f"], 52: ["Resist Toxic", "%"],
    53: ["Immune to Toxic"], 54: ["Resist Surges", "%"], 55: ["Immune to Surges"],
    56: ["Surge", "%", "lv", quarter, quarter], 57: ["Targets Aku"], 58: ["Shield Piercer", "%"],
    59: ["Soulstrike"], 60: ["Curse", "%", "f"], 61: ["Shorter Time Between Attacks", (v) => `-${v}%`],
    62: ["Mini-Wave", "%", "lv"], 63: ["Colossus Slayer"], 64: ["Behemoth Slayer", "%", "f"],
    65: ["Mini-Surge", "%", "lv", quarter, quarter], 66: ["Sage Slayer"], 67: ["Explosion", "%", quarter],
    68: ["Counter-Surge"], 69: ["Immune to Explosions"], 70: ["Attack Up+", "%"], 71: ["Health Up+", "%"],
    72: ["Shorter Recharge", "%"], 73: ["New Cat Combo"],
  };

  // ---------- small helpers ----------

  const seconds = (frames) => `${+(frames / FPS).toFixed(2)}s`;
  /** Names for the bits that are on. */
  const bitNames = (bits, names) => names.filter((_, i) => bits & (1 << i));
  /** Same rounding as the source: halves go up. */
  const round = (n) => Math.round(n + Number.EPSILON);

  /** Growth multiplier. Level 1 is x1, and each block of 10 levels adds its own % per level. */
  function levelMultiplier(curve, level) {
    let multiplier = 0.8; // the first level adds the missing 0.2
    for (let i = 0, from = 0; i < curve.length && level > from; i++, from += 10) {
      multiplier += Math.min(level - from, 10) * (curve[i] / 100);
    }
    return multiplier;
  }

  // ---------- reading the data ----------

  /** One form ready for compute(), or null. `formIndex` starts at 0. */
  function getForm(data, catId, formIndex = 0) {
    const cat = data.cats[catId];
    const form = cat?.forms[formIndex];
    if (!form) return null;
    return {
      ...form,
      catId: Number(catId),
      formIndex,
      rarity: cat.rarity,
      maxLevel: cat.max,
      curve: data.curves[cat.curve],
      icon: iconUrl(catId, formIndex, cat.egg),
      talents: formIndex >= TALENT_FORM ? cat.talents ?? null : null,
    };
  }

  /** The icon folders count cats from 0, our IDs count from 1. Egg cats borrow their egg's picture. */
  function iconUrl(catId, formIndex = 0, egg) {
    const eggId = egg?.[formIndex];
    return `${ICONS}${eggId === undefined ? `u/${catId - 1}` : `s/${eggId}`}/${formIndex}.png`;
  }

  /** Every talent at its highest level, for compute(). Pass { ultra: false } to leave out Ultra Talents. */
  function maxTalents(form, { ultra = true } = {}) {
    const list = form.talents?.list ?? [];
    return Object.fromEntries(list.filter((t) => ultra || !t[2]).map((t) => [t[0], t[1]]));
  }

  // ---------- talents ----------

  /** The four values of a talent at a level. They grow evenly from level 1 to the highest level. */
  function talentValues([, max, , ...ends], level) {
    return [0, 2, 4, 6].map((i) => {
      const from = ends[i] ?? 0, to = ends[i + 1] ?? 0;
      return max > 1 ? Math.trunc(from + ((level - 1) * (to - from)) / (max - 1)) : from;
    });
  }

  /** Text such as "8% to 80%, 3s". */
  function talentText(talent) {
    const low = talentValues(talent, 1), high = talentValues(talent, talent[1]);
    const [, ...units] = TALENTS[talent[0]] ?? [];
    const show = (unit, v) => {
      if (typeof unit === "function") return String(unit(v));
      return unit === "f" ? seconds(v) : unit === "lv" ? `Lv ${v}` : `${v}${unit}`;
    };
    if ([56, 65].includes(talent[0])) { // the last two values are where the surge can appear
      return `${show("%", low[0])} to ${show("%", high[0])}, Lv ${high[1]}, ` +
        `range ${high[2] >> 2}~${(high[2] >> 2) + (high[3] >> 2)}`;
    }
    return units.map((unit, i) => {
      if (!low[i] && !high[i]) return "";
      return low[i] === high[i] ? show(unit, high[i]) : `${show(unit, low[i])} to ${show(unit, high[i])}`;
    }).filter(Boolean).join(", ");
  }

  /** Change `s` (a working copy of the form) the way one talent does. */
  function applyTalent(s, id, [v1, v2, v3, v4]) {
    const old = (ability) => s.ab.get(ability) ?? [];
    /** Add to an ability's values, or start from 0 if the cat did not have it. */
    const add = (ability, ...values) => s.ab.set(ability, values.map((v, i) => v + (old(ability)[i] ?? 0)));
    const surge = (ability) => s.ab.set(ability,
      [v1 + (old(ability)[0] ?? 0), v3 >> 2, (v3 >> 2) + (v4 >> 2), v2 + (old(ability)[3] ?? 0)]);

    if (RESISTANCES[id]) { s.resist.set(id, v1); return; }
    if (id >= 33 && id <= 41) { s.trait |= 1 << (id - 33); return; }
    switch (id) {
      case 1: add(21, v1, v3 ? 100 - v3 : 0, v2); break;
      case 2: add(22, v1, v2); break;
      case 3: add(23, v1, v2); break;
      case 4: s.ab.set(24, []); break;
      case 5: s.ab.set(25, []); break;
      case 6: s.ab.set(26, []); break;
      case 7: s.ab.set(28, []); break;
      case 8: add(30, v1); break;
      case 10: s.ab.set(1, [old(1)[0] ?? 100 - v1, v2 + (old(1)[1] ?? 0)]); break;
      case 11: add(2, v1); break;
      case 12: s.ab.set(3, []); break;
      case 13: add(4, v1); break;
      case 14: s.ab.set(5, []); break;
      case 15: add(7, v1); break;
      case 16: s.ab.set(10, []); break;
      case 17: add(13, v1, v2); break;
      case 23: s.ab.set(16, []); break;
      case 25: s.cost -= v1; break;
      case 26: s.cd -= v1; break;
      case 27: s.speed += v1; break;
      case 29: s.imu |= 128; break;
      case 31: s.atkUp = 1 + v1 / 100; break;
      case 32: s.hpUp = 1 + v1 / 100; break;
      case 42: s.trait |= 1024; break;
      case 43: s.trait |= 512; break;
      case 44: s.imu |= 32; break;
      case 45: s.imu |= 2; break;
      case 46: s.imu |= 4; break;
      case 47: s.imu |= 8; break;
      case 48: s.imu |= 1; break;
      case 49: s.imu |= 64; break;
      case 50: add(9, v1, v2); break;
      case 51: add(32, v1, v2); break;
      case 53: s.imu |= 256; break;
      case 55: s.imu |= 16; break;
      case 56: surge(15); break;
      case 57: s.trait |= 2048; break;
      case 58: add(8, v1); break;
      case 59: s.ab.set(6, []); break;
      case 60: add(33, v1, v2); break;
      case 61: s.tba = Math.trunc((s.tba * (100 - v1)) / 100); break;
      case 62: add(12, v1, v2); break;
      case 63: s.ab.set(17, []); break;
      case 64: s.ab.set(18, [v1, v2]); break;
      case 65: surge(14); break;
      case 66: s.ab.set(42, []); break;
      case 67: s.ab.set(45, [v1 + (old(45)[0] ?? 0), v2 >> 2, (v2 + v3) >> 2]); break;
      case 68: s.ab.set(40, []); break;
      case 69: s.imu |= 1024; break;
      case 70: s.atkUpPlus = 1 + v1 / 100; break;
      case 71: s.hpUpPlus = 1 + v1 / 100; break;
      case 72: s.ab.set(48, [v1]); break;
      case 73: s.ab.set(49, []); break;
    }
  }

  // ---------- abilities in English ----------

  /** [name, details] for one ability. `s` is the form after talents. */
  function describeAbility(id, v, s, allTreasures) {
    const [a, b, c, d] = v;
    const helped = allTreasures && s.trait & TREASURE_TRAITS;
    const mixed = helped && s.trait & OTHER_TRAITS;
    /** Two answers when treasures help against only some of the cat's traits. */
    const vary = (plain, better) => (mixed ? `${better} (${plain} vs ${bitNames(mixed, TRAITS).join(", ")})` : helped ? better : plain);
    const lasts = (frames) => vary(seconds(frames), seconds(Math.trunc(frames * TREASURE_TIME)));
    const wave = () => `${a}% chance, Lv ${b}, reaches ${132.5 + 200 * b}`;
    const surge = () => `${a}% chance, Lv ${d}, range ${b}~${c}, lasts ${seconds(d * 20)}`;
    switch (id) {
      case 1: return ["Strengthen", `+${b}% attack at ${a}% HP or less`];
      case 2: return ["Survive", `${a}% chance to survive a lethal hit once`];
      case 3: return ["Base Destroyer", "x4 damage to bases"];
      case 4: return ["Critical Hit", `${a}% chance`];
      case 5: return ["Zombie Killer", "Stops zombies reviving"];
      case 6: return ["Soulstrike", "Attacks zombie corpses"];
      case 7: return ["Barrier Breaker", `${a}% chance`];
      case 8: return ["Shield Piercer", `${a}% chance`];
      case 9: return ["Savage Blow", `${a}% chance of +${b}% damage`];
      case 10: return ["Extra Money", "x2 money from defeated enemies"];
      case 11: return ["Metal", "Takes 1 damage from anything but critical hits and toxic"];
      case 12: return ["Mini-Wave", `${wave()}, 20% damage`];
      case 13: return ["Wave", wave()];
      case 14: return ["Mini-Surge", `${surge()}, 20% damage`];
      case 15: return ["Surge", surge()];
      case 16: return ["Wave Shield", "Stops waves for cats behind"];
      case 17: return ["Colossus Slayer", "x1.6 damage dealt, x0.7 taken"];
      case 18: return ["Behemoth Slayer", `x2.5 damage dealt, x0.6 taken, ${a}% chance to dodge for ${seconds(b)}`];
      case 19: return ["Witch Killer", "x5 damage dealt, x0.1 taken"];
      case 20: return ["Eva Angel Killer", "x5 damage dealt, x0.2 taken"];
      case 21: return ["Weaken", `${a}% chance to cut attack to ${b}% for ${lasts(c)}`];
      case 22: return ["Freeze", `${a}% chance for ${lasts(b)}`];
      case 23: return ["Slow", `${a}% chance for ${lasts(b)}`];
      case 24: return ["Attacks Only", "Can only hit its target traits"];
      case 25: return ["Strong Against",
        vary("x1.5 damage dealt, x0.5 taken", "x1.8 damage dealt, x0.4 taken")];
      case 26: return ["Resistant", vary("x1/4 damage taken", "x1/5 damage taken")];
      case 27: return ["Insanely Tough", vary("x1/6 damage taken", "x1/7 damage taken")];
      case 28: return ["Massive Damage", vary("x3 damage dealt", "x4 damage dealt")];
      case 29: return ["Insane Damage", vary("x5 damage dealt", "x6 damage dealt")];
      case 30: return ["Knockback", `${a}% chance`];
      case 32: return ["Dodge", `${a}% chance for ${lasts(b)}`];
      case 33: return ["Curse", `${a}% chance for ${lasts(b)}`];
      case 37: return ["Kamikaze", "Attacks once, then disappears"];
      case 40: return ["Counter-Surge", "Answers enemy surges with its own"];
      case 42: return ["Sage Slayer", "x1.2 damage dealt, x0.5 taken, resists Sage effects"];
      case 43: return ["Conjure", "Summons a spirit"];
      case 44: return ["Metal Killer", `Removes ${a}% of a Metal enemy's current HP`];
      case 45: return ["Explosion", `${a}% chance at ${b === c || c === undefined ? b : `${b}~${c}`}`];
      case 48: return ["Shorter Recharge", `-${a}% on every second one you deploy`];
      case 49: return ["New Cat Combo", ""];
      case 50: return ["Effect Boost",
        `+${c}% chance${d ? ` and +${seconds(d)}` : ""} to ${{ 21: "Weaken", 22: "Freeze", 23: "Slow" }[b] ?? "effects"} at ${a}% HP or less`];
      default: return [`Ability ${id}`, v.join(", ")];
    }
  }

  /** A few words for a small chip, such as "Freeze 40% (3.0s)" or "Lv.3 Surge (400–700)". */
  function shortAbility(id, [a, b, c, d], name, s, allTreasures) {
    const chance = a < 100 ? ` ${a}%` : "";
    const time = (frames) => {
      const helped = allTreasures && s.trait & TREASURE_TRAITS;
      const plain = (frames / FPS).toFixed(1);
      const longer = (Math.trunc(frames * TREASURE_TIME) / FPS).toFixed(1);
      if (!helped) return `${plain}s`;
      return s.trait & OTHER_TRAITS ? `${plain}–${longer}s` : `${longer}s`; // depends on the trait
    };
    switch (id) {
      case 1: return `${name} +${b}% (≤${a}% HP)`;
      case 2: case 4: case 7: case 8: case 30: case 44: return `${name} ${a}%`;
      case 9: return `${name} ${a}% (+${b}%)`;
      case 12: case 13: return `Lv.${b} ${name}${chance}`;
      case 14: case 15: return `Lv.${d} ${name}${chance} (${b}–${c})`;
      case 21: return `${name} ${a}% (${time(c)})`;
      case 22: case 23: case 32: case 33: return `${name} ${a}% (${time(b)})`;
      case 45: return `${name}${chance} (${b === c || c === undefined ? b : `${b}–${c}`})`;
      default: return name;
    }
  }

  // ---------- the calculator ----------

  /**
   * Work out a form's real stats.
   * @param form          from getForm()
   * @param level         1 to form.maxLevel (a number outside that is moved to the nearest end)
   * @param allTreasures  false leaves out treasures only. The Research upgrade still counts as maxed
   * @param talents       { talent number: level }, or nothing. Ignored before the True Form
   */
  function compute(form, { level = 30, allTreasures = true, talents = null } = {}) {
    level = Math.min(Math.max(Math.trunc(level) || 1, 1), form.maxLevel);

    // A working copy, so talents never change the loaded data.
    const s = {
      trait: form.trait ?? 0, imu: form.imu ?? 0, cost: form.cost ?? 0, cd: form.cd ?? 0,
      speed: form.speed ?? 0, tba: form.tba ?? 0,
      ab: new Map((form.ab ?? []).map(([id, ...values]) => [id, values])),
      resist: new Map(), hpUp: 1, hpUpPlus: 1, atkUp: 1, atkUpPlus: 1,
    };
    const talentList = (form.talents?.list ?? []).map((talent) => {
      const [id, max, ultra] = talent;
      const active = Math.min(Math.max(Math.trunc(talents?.[id]) || 0, 0), max);
      if (active) {
        applyTalent(s, id, talentValues(talent, active));
        if (TARGETED_TALENTS.has(id)) s.trait |= form.talents.trait;
      }
      return { id, name: TALENTS[id]?.[0] ?? `Talent ${id}`, text: talentText(talent), ultra: !!ultra, maxLevel: max, level: active };
    });

    // HP and attack: round after the level, then drop the decimals after each bonus.
    const growth = levelMultiplier(form.curve, level);
    const treasure = allTreasures ? TREASURE_STATS : 1;
    const grow = (base, ...bonuses) =>
      bonuses.reduce((value, bonus) => Math.trunc(value * bonus), Math.trunc(round(base * growth) * treasure));
    const hp = grow(form.hp ?? 0, s.hpUp, s.hpUpPlus);

    const pre = form.pre ?? [0];
    const ld = form.ld ?? [];
    const abHits = form.abHits ?? 4;
    const hits = (form.atk ?? [0]).map((base, i) => {
      // A form with one area uses it for every hit.
      const [start, length] = ld[i] ?? ld[0] ?? [];
      return {
        damage: grow(base, s.atkUp, s.atkUpPlus),
        timeSec: (pre[i] ?? 0) / FPS,
        range: start === undefined ? null
          : { min: Math.min(start, start + length), max: Math.max(start, start + length) },
        hasAbilities: Boolean(abHits & (4 >> i)),
      };
    });
    const atk = hits.reduce((sum, hit) => sum + hit.damage, 0);

    // The next attack starts after the backswing or the wait, whichever ends later.
    const cycle = Math.max(...pre) + Math.max(form.back ?? 0, s.tba - 1);

    const type = form.type ?? 0;
    const areas = hits.map((hit) => hit.range).filter(Boolean);
    const recharge = Math.max(MIN_RECHARGE, s.cd - RESEARCH_RECHARGE - (allTreasures ? TREASURE_RECHARGE : 0));

    return {
      name: form.n,
      level,
      hp,
      atk,
      hits,
      dps: (atk * FPS) / cycle,
      attackCycleSec: cycle / FPS,
      foreswingSec: pre[0] / FPS,
      backswingSec: (form.back ?? 0) / FPS,
      rechargeSec: form.cd ? recharge / FPS : null, // spirits are summoned, not deployed
      cost: Math.floor(s.cost * COST_MULTIPLIER),
      range: form.range ?? 0,
      // Where hits can land, for Long Distance and Omni Strike. Null for ordinary attacks.
      effectiveRange: areas.length ? {
        type: type & OMNI ? "Omni Strike" : "Long Distance",
        min: Math.min(...areas.map((area) => area.min)),
        max: Math.max(...areas.map((area) => area.max)),
      } : null,
      speed: s.speed,
      kb: form.kb ?? 0,
      targetType: type & AREA ? "Area" : "Single",
      traits: bitNames(s.trait, TRAITS),
      abilities: [...s.ab].map(([id, values]) => {
        const [name, text] = describeAbility(id, values, s, allTreasures);
        const ability = { id, name, text, short: shortAbility(id, values, name, s, allTreasures) };
        return id === 43 ? { ...ability, spiritId: values[0] } : ability;
      }),
      immunities: bitNames(s.imu, IMMUNITIES),
      resistances: [...s.resist].map(([id, percent]) => ({ name: RESISTANCES[id], percent })),
      talents: talentList,
    };
  }

  root.CatStats = { getForm, compute, maxTalents, iconUrl, levelMultiplier, RARITIES, TRAITS, IMMUNITIES };
  if (typeof module !== "undefined") module.exports = root.CatStats; // for the Node tests
})(typeof self !== "undefined" ? self : globalThis);
