// A chain as a hailstone, cut in half. A real one is carried up and down in a
// storm cloud and freezes a new layer each time: cloudy ice on some trips, clear
// ice on others. Here every hop leaves a layer: cloudy when the number rose,
// clear when it fell, and thicker the longer the language took.

import { chainFrom } from "./collatz.js";
import { inks, sharpen } from "./dom.js";

const CORE = 7;
const POINTS = 36;

// One character per hop, so a stone is small enough to keep.
export const layerOf = (ms) => Math.min(Math.round(Math.log2(1 + ms) * 3), 35).toString(36);

// The radius after each hop, in the stone's own units.
const radiiOf = (layers) => {
  let radius = CORE;
  return [...layers].map((layer) => (radius += 0.8 + parseInt(layer, 36) * 0.09));
};

// Long chains make bigger stones, but a stone always fits its place.
const pixelsFor = (radius, largest) => largest * (0.2 + 0.8 * (1 - Math.exp(-(radius - CORE) / 90)));

export const stoneRadius = (layers, largest) => pixelsFor(radiiOf(layers).at(-1) ?? CORE, largest);

// No hailstone is round. Each seed has lumps of its own.
const lumpsOf = (seed) => {
  const turn = (k) => ((Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1) * Math.PI * 2;
  return Array.from({ length: POINTS }, (_, i) => {
    const angle = (i / POINTS) * Math.PI * 2;
    const bump = [2, 3, 5, 7].reduce((sum, k) => sum + Math.cos(k * angle + turn(k)) / k, 0);
    return { x: Math.cos(angle), y: Math.sin(angle), bump };
  });
};

const ring = (context, lumps, radius, roughness) => {
  const at = ({ x, y, bump }) => [x * radius * (1 + bump * roughness), y * radius * (1 + bump * roughness)];
  const points = lumps.map(at);
  context.beginPath();
  points.forEach(([x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % POINTS];
    const middle = [(x + nextX) / 2, (y + nextY) / 2];
    if (i === 0) {
      const [lastX, lastY] = points.at(-1);
      context.moveTo((x + lastX) / 2, (y + lastY) / 2);
    }
    context.quadraticCurveTo(x, y, ...middle);
  });
  context.closePath();
};

// Draws the stone into the canvas and gives its radius in pixels.
// `marked` is a hop to pick out, or null.
export const drawStone = (canvas, { seed, layers }, largest, marked = null) => {
  const [cloudy, clear, rim, core, mark] = inks("ice-cloudy", "ice-clear", "ice-rim", "ink", "mark");
  const radii = radiiOf(layers);
  const outer = radii.at(-1) ?? CORE;
  const pixels = pixelsFor(outer, largest);
  const scale = pixels / outer;
  const size = Math.ceil(pixels * 2.3);
  const context = sharpen(canvas, size, size);
  context.translate(size / 2, size / 2);
  const lumps = lumpsOf(seed);
  const rough = (radius) => 0.1 * Math.min(radius / 80, 1);

  // From the outside in, so each layer is what the next one leaves showing.
  const numbers = chainFrom(seed);
  for (let i = radii.length - 1; i >= 0; i--) {
    ring(context, lumps, radii[i] * scale, rough(radii[i]));
    context.fillStyle = i === marked ? mark : numbers[i] % 2 ? cloudy : clear;
    context.fill();
  }
  ring(context, lumps, outer * scale, rough(outer));
  context.strokeStyle = rim;
  context.lineWidth = 1.5;
  context.stroke();
  ring(context, lumps, Math.max(CORE * scale * 0.55, 1.6), 0);
  context.fillStyle = core;
  context.fill();
  return pixels;
};
