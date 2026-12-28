import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecords, loadRun, parseRecords, recordChains, saveRun } from "../web/records.js";

const createStorage = (entries = {}) => {
  const items = new Map(Object.entries(entries));
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  };
};

test("records add up and survive a reload", () => {
  const storage = createStorage();
  const records = createRecords(storage);
  records.addHop("cobol", 4, false);
  records.addHop("cobol", 2, true);
  records.addFailure("cobol");
  records.addChain(27, "123");
  records.addChain(27, "321");
  records.save();
  const again = createRecords(storage);
  assert.deepEqual(again.language("cobol"), { hops: 2, total: 6, min: 2, max: 4, last: [4, 2], failures: 1, lies: 1 });
  assert.equal(again.all.chains, 2);
  assert.deepEqual(again.all.seeds, [27]);
  assert.deepEqual(again.all.stones.map((stone) => stone.layers), ["123", "321"]);
  assert.equal(again.language("piet").hops, 0);
});

test("two tabs add to the same records instead of erasing each other", () => {
  const storage = createStorage();
  const [left, right] = [createRecords(storage), createRecords(storage)];
  left.addHop("go", 1, false);
  right.addHop("go", 3, false);
  right.addChain(6, "1");
  left.save();
  right.save();
  left.save();
  for (const tab of [left, right, createRecords(storage)]) {
    assert.equal(tab.language("go").hops, 2);
    assert.equal(tab.all.chains, 1);
  }
});

test("broken or foreign storage starts from nothing instead of crashing", () => {
  for (const junk of [null, "", "{", "null", "[]", '{"version":7}', '{"version":1,"seeds":4,"stones":[null,{}],"languages":{"go":3,"c":{"hops":"x"}}}']) {
    const records = parseRecords(junk);
    assert.deepEqual([records.chains, records.seeds, records.stones, records.languages], [0, [], [], {}], String(junk));
  }
  const refuse = () => {
    throw new Error("storage is off");
  };
  const records = createRecords({ getItem: refuse, setItem: refuse, removeItem: refuse });
  records.addChain(6, "1");
  records.save();
  assert.equal(records.all.chains, 1);
  records.save();
  assert.equal(records.all.chains, 1);
});

test("records name the longest and the highest chain", () => {
  const { longest, highest } = recordChains([27, 6171, 9663, 8192]);
  assert.deepEqual([longest.seed, longest.steps], [6171, 261]);
  assert.deepEqual([highest.seed, highest.peak], [9663, 27_114_424]);
  assert.deepEqual(recordChains([]), { longest: null, highest: null });
});

test("a run on screen comes back after a reload, with its numbers worked out again", () => {
  const storage = createStorage();
  const hops = [
    { from: 6, n: 3, id: "ada", ms: 1 },
    { from: 3, n: 10, id: "bash", ms: 2, claimed: 11 },
  ];
  saveRun(storage, { seed: 6, hops }, true);
  assert.deepEqual(loadRun(storage), { seed: 6, hops, paused: true });
});

test("a run that makes no sense is dropped", () => {
  const load = (text) => loadRun(createStorage({ "hailstone.run": text }));
  assert.equal(loadRun(createStorage()), null);
  assert.equal(load("{"), null);
  assert.equal(load('{"seed":0,"hops":[]}'), null);
  assert.equal(load('{"seed":2,"hops":[["go",1],["go",1]]}'), null);
  assert.equal(load('{"seed":27,"hops":[["go","fast"]]}'), null);
});
