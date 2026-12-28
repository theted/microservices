// Every chain that came down in this browser, drawn from 1 upwards. Two chains
// that meet at a number fall the same way from there, so together they make one
// tree. Going up, an even number leans one way and an odd one turns the other.

import { chainFrom } from "./collatz.js";
import { inks, sharpen } from "./dom.js";

const EVEN_TURN = 0.1;
const ODD_TURN = -0.21;
const LEAN = -Math.PI / 2 - 0.3; // the trunk is all halvings, which lean right

// Gives a map from each number to { x, y, below, chains }, in arbitrary units.
export const growTree = (seeds) => {
  const tree = new Map([[1, { x: 0, y: 0, heading: LEAN, reach: 10, chains: 0 }]]);
  for (const seed of seeds) {
    const down = chainFrom(seed).reverse();
    down.forEach((n, i) => {
      if (!tree.has(n)) {
        const below = tree.get(down[i - 1]);
        const heading = below.heading + (n % 2 ? ODD_TURN : EVEN_TURN);
        const reach = below.reach * 0.99;
        tree.set(n, {
          x: below.x + Math.cos(heading) * reach,
          y: below.y + Math.sin(heading) * reach,
          heading,
          reach,
          below: down[i - 1],
          chains: 0,
        });
      }
      tree.get(n).chains += 1;
    });
  }
  return tree;
};

export const drawTree = (canvas, seeds, latest) => {
  const [rise, fall, ink] = inks("rise", "fall", "ink");
  const width = canvas.parentElement.clientWidth;
  const height = canvas.parentElement.clientHeight;
  const context = sharpen(canvas, width, height);
  const tree = growTree(seeds);
  const spots = [...tree.values()];
  const [xs, ys] = [spots.map((spot) => spot.x), spots.map((spot) => spot.y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 14;
  const scale = Math.min((width - pad * 2) / Math.max(right - left, 60), (height - pad * 2) / Math.max(bottom - top, 60));
  const x = (spot) => width / 2 + (spot.x - (left + right) / 2) * scale;
  const y = (spot) => height - pad + (spot.y - bottom) * scale;

  context.lineCap = "round";
  for (const [n, spot] of tree) {
    if (n === 1) continue;
    const below = tree.get(spot.below);
    context.beginPath();
    context.moveTo(x(below), y(below));
    context.lineTo(x(spot), y(spot));
    context.strokeStyle = n % 2 ? rise : fall;
    context.lineWidth = 1.2 + Math.log2(spot.chains) * 0.8;
    context.stroke();
  }
  if (latest) {
    context.strokeStyle = ink;
    context.lineWidth = 1.4;
    context.lineJoin = "round";
    context.beginPath();
    for (const n of chainFrom(latest)) context.lineTo(x(tree.get(n)), y(tree.get(n)));
    context.stroke();
    context.beginPath();
    context.arc(x(tree.get(latest)), y(tree.get(latest)), 4.5, 0, Math.PI * 2);
    context.fillStyle = ink;
    context.fill();
  }
  return tree.size;
};
