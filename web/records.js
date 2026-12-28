// What this browser remembers: chains that came down, their stones, and how
// long each language takes. Changes collect in `pending` and are added to what
// is stored, not written over it, so two open tabs don't erase each other.

import { chainFrom, MAX_SEED } from "./collatz.js";

const KEY = "hailstone.records";
const STONES_KEPT = 40;
const RUNS_KEPT = 12;

const blank = () => ({ version: 1, chains: 0, seeds: [], stones: [], languages: {} });
const blankLanguage = () => ({ hops: 0, total: 0, min: null, max: null, last: [], failures: 0, lies: 0 });

const least = (...values) => Math.min(...values.filter((value) => value !== null));
const most = (...values) => Math.max(...values.filter((value) => value !== null));

const mergeLanguage = (a, b) => ({
  hops: a.hops + b.hops,
  total: a.total + b.total,
  min: a.hops + b.hops ? least(a.min, b.min) : null,
  max: a.hops + b.hops ? most(a.max, b.max) : null,
  last: [...a.last, ...b.last].slice(-RUNS_KEPT),
  failures: a.failures + b.failures,
  lies: a.lies + b.lies,
});

export const merge = (a, b) => ({
  version: 1,
  chains: a.chains + b.chains,
  seeds: [...new Set([...a.seeds, ...b.seeds])],
  stones: [...a.stones, ...b.stones].slice(-STONES_KEPT),
  languages: Object.fromEntries(
    [...new Set([...Object.keys(a.languages), ...Object.keys(b.languages)])].map((id) => [
      id,
      mergeLanguage(a.languages[id] ?? blankLanguage(), b.languages[id] ?? blankLanguage()),
    ]),
  ),
});

const isCount = (value) => Number.isFinite(value) && value >= 0;
const isSeed = (value) => Number.isInteger(value) && value >= 1 && value <= MAX_SEED;
const list = (value) => (Array.isArray(value) ? value : []);

// Storage can hold anything: an older version, half a write, somebody's edit.
// Keep what makes sense and drop the rest.
export const parseRecords = (text) => {
  let data;
  try {
    data = JSON.parse(text);
  } catch {}
  if (data?.version !== 1) return blank();
  const languages = {};
  for (const [id, kept] of Object.entries(data.languages ?? {})) {
    if (![kept?.hops, kept?.total, kept?.failures, kept?.lies].every(isCount)) continue;
    if (kept.hops > 0 && ![kept.min, kept.max].every(isCount)) continue;
    languages[id] = { ...blankLanguage(), ...kept, last: list(kept.last).filter(isCount) };
  }
  return {
    version: 1,
    chains: isCount(data.chains) ? data.chains : 0,
    seeds: list(data.seeds).filter(isSeed),
    stones: list(data.stones).filter((stone) => isSeed(stone?.seed) && /^[0-9a-z]*$/.test(stone.layers)),
    languages,
  };
};

export const createRecords = (storage) => {
  const read = () => {
    try {
      return parseRecords(storage.getItem(KEY));
    } catch {
      return blank(); // storage is switched off
    }
  };
  let pending = blank();
  let all = read();
  let changed = false;

  const change = (edit) => {
    edit(all);
    edit(pending);
    changed = true;
  };
  const language = (records, id) => (records.languages[id] ??= blankLanguage());

  return {
    get all() {
      return all;
    },
    language: (id) => all.languages[id] ?? blankLanguage(),
    addHop: (id, ms, lied) =>
      change((records) => {
        const one = { ...blankLanguage(), hops: 1, total: ms, min: ms, max: ms, last: [ms], lies: lied ? 1 : 0 };
        records.languages[id] = mergeLanguage(language(records, id), one);
      }),
    addFailure: (id) => change((records) => (language(records, id).failures += 1)),
    addChain: (seed, layers) =>
      change((records) => {
        records.chains += 1;
        if (!records.seeds.includes(seed)) records.seeds.push(seed);
        records.stones = [...records.stones, { seed, layers }].slice(-STONES_KEPT);
      }),
    // Writes what is new, and picks up what other tabs wrote meanwhile.
    save: () => {
      all = merge(read(), pending);
      if (!changed) return;
      try {
        storage.setItem(KEY, JSON.stringify(all));
        pending = blank();
        changed = false;
      } catch {} // full or switched off: keep it for this visit
    },
    clear: () => {
      pending = blank();
      all = blank();
      changed = false;
      try {
        storage.removeItem(KEY);
      } catch {}
    },
  };
};

// The chain that took the most steps, and the one that climbed highest.
export const recordChains = (seeds) => {
  let longest = null;
  let highest = null;
  for (const seed of seeds) {
    const numbers = chainFrom(seed);
    const found = { seed, steps: numbers.length - 1, peak: Math.max(...numbers) };
    if (!longest || found.steps > longest.steps) longest = found;
    if (!highest || found.peak > highest.peak) highest = found;
  }
  return { longest, highest };
};

// The chain on screen, kept for a reload of this tab.
const RUN_KEY = "hailstone.run";

export const saveRun = (storage, chain, paused) => {
  try {
    const hops = chain.hops.map(({ id, ms, claimed }) => (claimed === undefined ? [id, ms] : [id, ms, claimed]));
    storage.setItem(RUN_KEY, JSON.stringify({ seed: chain.seed, hops, paused }));
  } catch {}
};

// Gives { seed, hops, paused } with every number worked out again, or null.
export const loadRun = (storage) => {
  try {
    const { seed, hops, paused } = JSON.parse(storage.getItem(RUN_KEY));
    const numbers = isSeed(seed) ? chainFrom(seed) : [];
    if (hops.length > numbers.length - 1) return null;
    if (!hops.every(([id, ms]) => typeof id === "string" && isCount(ms))) return null;
    const rebuilt = hops.map(([id, ms, claimed], i) => {
      const hop = { from: numbers[i], n: numbers[i + 1], id, ms };
      return Number.isFinite(claimed) ? { ...hop, claimed } : hop;
    });
    return { seed, hops: rebuilt, paused: paused === true };
  } catch {
    return null;
  }
};
