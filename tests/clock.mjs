// A clock the tests turn by hand, so minutes of relay pass in milliseconds.
const settle = () => new Promise((resolve) => setImmediate(resolve));

export const createClock = () => {
  let time = 0;
  const timers = new Set();
  const wait = (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const timer = { at: time + ms, fire: () => (timers.delete(timer), resolve()) };
      timers.add(timer);
      signal?.addEventListener("abort", timer.fire, { once: true });
    });
  const pass = async (ms) => {
    const end = time + ms;
    for (;;) {
      await settle();
      const next = [...timers].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) break;
      time = Math.max(time, next.at);
      next.fire();
    }
    time = end;
    await settle();
  };
  return { now: () => time, wait, pass };
};
