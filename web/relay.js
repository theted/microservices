// The relay: pick a random language, hand it the current number, trust (but
// verify) its answer, repeat until 1. This file knows nothing about the page:
// it reports through the `on` callbacks, and the tests drive it with a fake
// clock and fake languages.

import { MAX_SEED, step } from "./collatz.js";

export const REQUEST_TIMEOUT_MS = 12_000;
export const PAUSE_BETWEEN_CHAINS_MS = 2500;
const RETRY_DOWN_AFTER_MS = 20_000; // doubles with every failure in a row…
const RETRY_DOWN_AT_MOST_MS = 320_000; // …up to this
const RETRY_GATEWAY_AFTER_MS = 2000;
const ROLL_CALL_EVERY_MS = 20_000;
const CALLED_AT_ONCE = 4; // browsers open six connections; leave some for the relay

// Resolves after `ms`, or as soon as the signal aborts. Never rejects.
const waitFor = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = Number.isFinite(ms) ? setTimeout(resolve, ms) : null;
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

const REASONS = {
  500: "its program failed",
  502: "its container isn't running",
  504: "it took too long",
};

// Asks one language for one step, through the gateway. Gives { answer, ms },
// { error } when the language is at fault, or { offline } when the gateway is.
export const askGateway = async (service, n, signal, fetch = globalThis.fetch) => {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const tooLong = { error: `no answer in ${REQUEST_TIMEOUT_MS / 1000} s` };
  const started = performance.now();
  let response;
  try {
    response = await fetch(`/svc/${service.id}/?n=${n}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch {
    if (timeout.aborted) return tooLong;
    return signal?.aborted ? { error: "cancelled" } : { offline: true };
  }
  let body;
  try {
    body = await response.text();
  } catch {
    return timeout.aborted ? tooLong : { error: "the connection broke" };
  }
  if (!response.ok) return { error: REASONS[response.status] ?? `HTTP ${response.status}`, absent: response.status === 502 };
  const digits = body.match(/-?\d+/g)?.at(-1);
  if (digits === undefined) return { error: "it didn't answer with a number" };
  // The runner times the program itself, so HTTP and the gateway don't count.
  const run = response.headers.get("Server-Timing")?.match(/dur=([\d.]+)/);
  return { answer: Number(digits), ms: run ? Number(run[1]) : performance.now() - started };
};

// Is this language's container running? The runner answers HEAD without running
// anything, so asking costs next to nothing. (One built before it knew HEAD says
// 400, which is an answer too.) Null when there's no telling.
export const callGateway = async (service, fetch = globalThis.fetch) => {
  try {
    const { status } = await fetch(`/svc/${service.id}/`, { method: "HEAD", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return status === 502 ? false : status === 504 ? null : true;
  } catch {
    return null;
  }
};

export const createRelay = ({ services, on, ask = askGateway, call = callGateway, random = Math.random, now = Date.now, wait = waitFor }) => {
  const bench = new Map(); // id -> { until, strikes } for languages that failed
  const absent = new Set(); // ids of languages whose container isn't running
  let nextRollCall = Infinity;
  let team = services;
  let chain = null; // { seed, hops: [{ from, n, id, ms, claimed? }], finished, request }
  let lastId = null;
  let paused = false;
  let steps = 0; // single steps still owed while paused
  let delay = 400;
  let lastHopAt = -Infinity;
  let holdUntil = -Infinity; // a longer break than the delay: after a chain or a failure
  let trouble = null; // null, "offline" or "stranded"
  let nap = new AbortController();
  let callNap = new AbortController();

  // Something changed: end the current wait and look again.
  const wake = () => {
    nap.abort();
    nap = new AbortController();
  };
  const sleep = (ms) => wait(ms, nap.signal);

  const current = () => chain.hops.at(-1)?.n ?? chain.seed;
  const randomSeed = () => 1 + Math.floor(random() * MAX_SEED);
  const readyAt = () => Math.max(lastHopAt + delay, holdUntil);
  const benchedUntil = (service) => (absent.has(service.id) ? nextRollCall : (bench.get(service.id)?.until ?? 0));
  const isReady = (service) => !absent.has(service.id) && benchedUntil(service) <= now();

  const setTrouble = (kind, until) => {
    if (kind === trouble && kind !== "stranded") return; // the next try moves, so say it again
    trouble = kind;
    on.trouble?.(kind, until);
  };

  const finish = () => {
    chain.finished = true;
    holdUntil = now() + PAUSE_BETWEEN_CHAINS_MS;
    on.finish?.(chain);
  };

  // `hops` picks up a chain where a reload left it.
  const start = (seed = randomSeed(), hops = []) => {
    chain?.request.abort();
    chain = { seed, hops, finished: false, request: new AbortController() };
    lastHopAt = now();
    holdUntil = -Infinity;
    on.start?.(chain);
    if (current() === 1) finish();
    wake();
  };

  const pick = () => {
    const up = team.filter(isReady);
    const fresh = up.filter((service) => service.id !== lastId);
    const pool = fresh.length ? fresh : up;
    return pool[Math.floor(random() * pool.length)];
  };

  const sitOut = (service, reason) => {
    const strikes = (bench.get(service.id)?.strikes ?? 0) + 1;
    const pause = Math.min(RETRY_DOWN_AFTER_MS * 2 ** (strikes - 1), RETRY_DOWN_AT_MOST_MS);
    bench.set(service.id, { strikes, until: now() + pause });
    on.down?.(service, reason, now() + pause);
  };

  // Finds out who is there: everybody at first, later whoever was missing.
  const rollCall = async (called) => {
    const [gone, back] = [[], []];
    const queue = [...called];
    const caller = async () => {
      for (let service = queue.shift(); service; service = queue.shift()) {
        const present = await call(service);
        if (present === false && !absent.has(service.id)) {
          absent.add(service.id);
          gone.push(service);
        } else if (present && absent.delete(service.id)) {
          bench.delete(service.id);
          back.push(service);
          wake();
        }
      }
    };
    await Promise.all(Array.from({ length: CALLED_AT_ONCE }, caller));
    if (gone.length || back.length) on.rollCall?.({ gone, back });
  };
  const keepCalling = async () => {
    await rollCall(services);
    for (;;) {
      nextRollCall = now() + ROLL_CALL_EVERY_MS;
      wake(); // whoever waits for the roll call now knows when it is
      await wait(ROLL_CALL_EVERY_MS, callNap.signal);
      nextRollCall = Infinity; // it's on now
      await rollCall(services.filter(({ id }) => absent.has(id)));
    }
  };

  const hop = async () => {
    const service = pick();
    if (!service) {
      const until = Math.min(...team.map(benchedUntil));
      setTrouble("stranded", until);
      return sleep(Math.max(until - now(), 100));
    }

    const running = chain;
    const from = current();
    lastId = service.id;
    if (trouble !== "offline") on.asking?.(service, from);
    const result = await ask(service, from, running.request.signal);
    if (chain !== running) return; // a new seed started while we waited

    if (result.offline) {
      setTrouble("offline");
      return sleep(RETRY_GATEWAY_AFTER_MS);
    }
    if (result.error) {
      if (trouble === "offline") setTrouble(null);
      if (result.absent) absent.add(service.id);
      sitOut(service, result.error);
      holdUntil = now() + 150;
      return;
    }

    setTrouble(null);
    bench.delete(service.id);
    const n = step(from);
    const made = { from, n, id: service.id, ms: result.ms };
    if (result.answer !== n) made.claimed = result.answer;
    chain.hops.push(made);
    steps = Math.max(0, steps - 1);
    lastHopAt = now();
    on.hop?.(made, chain);
    if (n === 1) finish();
  };

  const run = async () => {
    keepCalling();
    for (;;) {
      if (paused && steps === 0) {
        await sleep(Infinity);
        continue;
      }
      // A single step doesn't wait for the delay.
      const hold = steps > 0 ? 0 : readyAt() - now();
      if (hold > 0) {
        await sleep(hold);
      } else if (chain.finished) {
        steps = Math.max(0, steps - 1);
        start();
      } else {
        await hop();
      }
    }
  };

  return {
    run,
    start: (seed) => {
      paused = false;
      steps = 0;
      start(seed);
    },
    resume: start,
    get chain() {
      return chain;
    },
    get paused() {
      return paused;
    },
    set paused(value) {
      paused = value;
      steps = 0;
      wake();
    },
    // One hop, then stop again.
    step: () => {
      paused = true;
      steps = 1;
      wake();
    },
    set delay(ms) {
      delay = ms;
      wake();
    },
    // Only these languages run from now on; an empty list means everyone.
    set team(list) {
      team = list?.length ? list : services;
      if (trouble === "stranded") setTrouble(null);
      wake();
    },
    // "ready", "resting" after a failure, or "absent".
    standing: (service) => (absent.has(service.id) ? "absent" : isReady(service) ? "ready" : "resting"),
    // Forget who failed and look again right away.
    retry: () => {
      bench.clear();
      wake();
      callNap.abort();
      callNap = new AbortController();
    },
  };
};
