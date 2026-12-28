import assert from "node:assert/strict";
import { test } from "node:test";
import { step } from "../web/collatz.js";
import { askGateway, callGateway, createRelay, PAUSE_BETWEEN_CHAINS_MS } from "../web/relay.js";
import { createClock } from "./clock.mjs";

const SERVICES = ["ada", "bash", "cobol"].map((id) => ({ id, name: id }));
const right = async (service, n) => ({ answer: step(n), ms: 1 });

// A relay on a fake clock that writes down everything it reports.
const setUp = ({ ask = right, call = async () => true, services = SERVICES } = {}) => {
  const clock = createClock();
  const events = [];
  const asked = [];
  const note = (name) => (...args) => events.push([name, ...args]);
  const on = Object.fromEntries(["start", "asking", "hop", "finish", "down", "trouble", "rollCall"].map((name) => [name, note(name)]));
  let turn = 0;
  const relay = createRelay({
    services,
    on,
    now: clock.now,
    wait: clock.wait,
    random: () => (turn = (turn + 0.37) % 1),
    call,
    ask: (service, n, signal) => (asked.push([service.id, n]), ask(service, n, signal)),
  });
  relay.delay = 100;
  return { clock, events, asked, relay, count: (name) => events.filter(([event]) => event === name).length };
};

const never = (signal) =>
  new Promise((resolve) => signal.addEventListener("abort", () => resolve({ error: "cancelled" }), { once: true }));

test("a chain runs down to 1, then a new one starts by itself", async () => {
  const { clock, relay, count } = setUp();
  relay.resume(6); // 6 3 10 5 16 8 4 2 1
  relay.run();
  await clock.pass(8 * 100 + 50);
  assert.deepEqual(relay.chain.hops.map((hop) => hop.n), [3, 10, 5, 16, 8, 4, 2, 1]);
  assert.equal(relay.chain.finished, true);
  assert.equal(count("finish"), 1);
  await clock.pass(PAUSE_BETWEEN_CHAINS_MS);
  assert.equal(count("start"), 2);
});

test("a seed picked in the break after a chain is kept", async () => {
  const { clock, relay, events } = setUp();
  relay.resume(2);
  relay.run();
  await clock.pass(200);
  assert.equal(relay.chain.finished, true);
  relay.start(27);
  await clock.pass(PAUSE_BETWEEN_CHAINS_MS * 2);
  assert.equal(relay.chain.seed, 27);
  assert.deepEqual(events.filter(([name]) => name === "start").map(([, chain]) => chain.seed), [2, 27]);
});

test("a new seed doesn't wait for a slow language, and ignores its late answer", async () => {
  const { clock, relay } = setUp({ ask: (service, n, signal) => (n === 9 ? never(signal) : right(service, n)) });
  relay.resume(9);
  relay.run();
  await clock.pass(1000);
  assert.equal(relay.chain.hops.length, 0);
  relay.start(8);
  await clock.pass(150);
  assert.deepEqual(relay.chain.hops.map(({ from, n }) => [from, n]), [[8, 4]]);
});

test("a wrong answer is recorded, and the right number goes on", async () => {
  const { clock, relay } = setUp({ ask: async (service, n) => ({ answer: n === 3 ? 11 : step(n), ms: 1 }) });
  relay.resume(6);
  relay.run();
  await clock.pass(350);
  assert.deepEqual(relay.chain.hops.map(({ n, claimed }) => [n, claimed]), [[3, undefined], [10, 11], [5, undefined]]);
});

test("a failing language sits out longer each time, and the number moves on without it", async () => {
  const { clock, relay, events, asked } = setUp({
    ask: async (service, n) => (service.id === "bash" ? { error: "down" } : right(service, n)),
  });
  relay.resume(27);
  relay.run();
  await clock.pass(100_000);
  const benched = events.filter(([name]) => name === "down");
  assert.ok(benched.length >= 3);
  assert.ok(benched.every(([, service]) => service.id === "bash"));
  const times = asked.filter(([id]) => id === "bash").length;
  assert.equal(times, benched.length);
  assert.ok(times <= 4, `asked ${times} times in 100 s`); // at 0, 20, 60 and 140 s
  assert.ok(relay.chain.hops.every((hop) => hop.id !== "bash"));
});

test("with every language down it says so once per try, and doesn't spin", async () => {
  let up = false;
  const { clock, relay, events, asked, count } = setUp({
    ask: async (service, n) => (up ? right(service, n) : { error: "down" }),
  });
  relay.resume(27);
  relay.run();
  await clock.pass(15_000);
  assert.equal(asked.length, 3);
  const [, kind, until] = events.findLast(([name]) => name === "trouble");
  assert.equal(kind, "stranded");
  assert.ok(until > clock.now());
  up = true;
  relay.retry();
  await clock.pass(500);
  assert.ok(count("hop") > 0);
  assert.equal(events.findLast(([name]) => name === "trouble")[1], null);
});

test("languages that aren't running are left out, and join when they start", async () => {
  const running = new Set(["ada"]);
  const isUp = ({ id }) => running.has(id);
  const { clock, relay, events, asked } = setUp({
    call: async (service) => isUp(service),
    ask: async (service, n) => (isUp(service) ? right(service, n) : { error: "not running", absent: true }),
  });
  relay.resume(6171);
  relay.run();
  await clock.pass(10_000);
  assert.ok(relay.chain.hops.length > 90, `${relay.chain.hops.length} hops`);
  assert.ok(asked.filter(([id]) => id !== "ada").length <= 1); // at most one, before the roll call was in
  assert.deepEqual(SERVICES.map(relay.standing), ["ready", "absent", "absent"]);
  running.add("cobol");
  await clock.pass(25_000);
  assert.deepEqual(SERVICES.map(relay.standing), ["ready", "absent", "ready"]);
  assert.ok(relay.chain.hops.some((hop) => hop.id === "cobol"));
  const { gone, back } = events.findLast(([name]) => name === "rollCall")[1];
  assert.deepEqual([gone, back.map(({ id }) => id)], [[], ["cobol"]]);
});

test("with no container running it waits for one instead of asking around", async () => {
  let up = false;
  const { clock, relay, events, asked, count } = setUp({
    call: async () => up,
    ask: async (service, n) => (up ? right(service, n) : { error: "not running", absent: true }),
  });
  relay.resume(27);
  relay.run();
  await clock.pass(60_000);
  assert.ok(asked.length <= 1, `asked ${asked.length} times`);
  const [, kind, until] = events.findLast(([name]) => name === "trouble");
  assert.equal(kind, "stranded");
  assert.ok(until > clock.now() && until <= clock.now() + 20_000);
  up = true;
  relay.retry();
  await clock.pass(1000);
  assert.ok(count("hop") > 0);
  assert.equal(events.findLast(([name]) => name === "trouble")[1], null);
});

test("the roll call tells running from stopped, and doesn't guess", async () => {
  const says = (status) =>
    callGateway(SERVICES[0], async (url, { method }) => {
      assert.deepEqual([method, url], ["HEAD", "/svc/ada/"]);
      return new Response(null, { status });
    });
  assert.deepEqual(await Promise.all([204, 400, 502, 504].map(says)), [true, true, false, null]);
  assert.equal(await callGateway(SERVICES[0], async () => Promise.reject(new TypeError("offline"))), null);
});

test("a gateway that doesn't answer is nobody's fault, and the relay picks up when it's back", async () => {
  let up = false;
  const { clock, relay, events, count } = setUp({
    ask: async (service, n) => (up ? right(service, n) : { offline: true }),
  });
  relay.resume(27);
  relay.run();
  await clock.pass(30_000);
  assert.equal(count("down"), 0);
  assert.deepEqual(events.filter(([name]) => name === "trouble").map(([, kind]) => kind), ["offline"]);
  up = true;
  await clock.pass(3000);
  assert.ok(count("hop") > 0);
  assert.equal(events.findLast(([name]) => name === "trouble")[1], null);
});

test("pause holds the number, and a step moves it exactly once", async () => {
  const { clock, relay } = setUp();
  relay.resume(27);
  relay.run();
  await clock.pass(350);
  relay.paused = true;
  const hops = relay.chain.hops.length;
  await clock.pass(60_000);
  assert.equal(relay.chain.hops.length, hops);
  relay.step();
  await clock.pass(60_000);
  assert.equal(relay.chain.hops.length, hops + 1);
  relay.paused = false;
  await clock.pass(250);
  assert.ok(relay.chain.hops.length > hops + 1);
});

test("a step still lands when the first language asked is down", async () => {
  const { clock, relay } = setUp({ ask: async (service, n) => (service.id === "cobol" ? right(service, n) : { error: "down" }) });
  relay.resume(27);
  relay.run();
  relay.step();
  await clock.pass(5000);
  assert.deepEqual(relay.chain.hops.map((hop) => hop.id), ["cobol"]);
});

test("a team of one can carry a whole chain", async () => {
  const { clock, relay } = setUp();
  relay.team = [SERVICES[1]];
  relay.resume(6);
  relay.run();
  await clock.pass(900);
  assert.equal(relay.chain.finished, true);
  assert.deepEqual([...new Set(relay.chain.hops.map((hop) => hop.id))], ["bash"]);
});

test("a chain picks up where a reload left it", async () => {
  const { clock, relay } = setUp();
  relay.resume(6, [{ from: 6, n: 3, id: "ada", ms: 1 }]);
  relay.run();
  await clock.pass(150);
  assert.deepEqual(relay.chain.hops.map((hop) => hop.n), [3, 10]);
});

test("what the gateway says is turned into an answer, a failure or an outage", async () => {
  const ada = SERVICES[0];
  const reply = (body, init) => async () => new Response(body, init);
  const ask = (fetch) => askGateway(ada, 27, undefined, fetch);
  assert.deepEqual(await ask(reply("? 82", { headers: { "Server-Timing": "run;dur=1.25" } })), { answer: 82, ms: 1.25 });
  assert.deepEqual(await ask(reply("I LET HIM GO")), { error: "it didn't answer with a number" });
  assert.deepEqual(await ask(reply("", { status: 502 })), { error: "its container isn't running", absent: true });
  assert.deepEqual(await ask(reply("", { status: 500 })), { error: "its program failed", absent: false });
  assert.deepEqual(await ask(reply("", { status: 504 })), { error: "it took too long", absent: false });
  assert.deepEqual(await ask(async () => Promise.reject(new TypeError("Failed to fetch"))), { offline: true });
  const broken = new Response(new ReadableStream({ pull: (stream) => stream.error(new TypeError("network error")) }));
  assert.deepEqual(await ask(async () => broken), { error: "the connection broke" });
});
