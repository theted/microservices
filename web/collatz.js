// The arithmetic, with no page and no network, so it can be tested on its own.

// Every seed below 10,000 stays at or under 27,114,424, which keeps the
// languages limited to 32-bit integers in the game.
export const MAX_SEED = 9999;

export const step = (n) => (n % 2 === 0 ? n / 2 : 3 * n + 1);

// Every number from the seed down to 1, the seed included.
export const chainFrom = (seed) => {
  const numbers = [seed];
  while (numbers.at(-1) !== 1) numbers.push(step(numbers.at(-1)));
  return numbers;
};

// A whole number from 1 to MAX_SEED, or null. Takes "9,663" and " 27 " too.
export const parseSeed = (text) => {
  const digits = String(text ?? "").trim().replace(/[\s,]/g, "");
  const seed = /^\d{1,6}$/.test(digits) ? Number(digits) : 0;
  return seed >= 1 && seed <= MAX_SEED ? seed : null;
};

export const format = new Intl.NumberFormat("en").format;

// Two figures are enough to tell 0.62 ms from 0.9 ms; whole numbers from 10 up.
// The space in between never breaks a line.
export const formatMs = (ms) => {
  if (ms >= 9950) return `${Math.round(ms / 1000)}\u00a0s`;
  if (ms >= 995) return `${(ms / 1000).toFixed(1)}\u00a0s`;
  if (ms >= 9.95) return `${Math.round(ms)}\u00a0ms`;
  return `${ms < 0.995 ? ms.toFixed(2) : ms.toFixed(1)}\u00a0ms`;
};
