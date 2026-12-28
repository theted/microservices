// The chart, on "hailstone paper". The height is the number on a log scale, so
// halving always falls at one angle and tripling always climbs at another, and
// the paper can be ruled with exactly those lines. A green falling line is a
// number that only ever halves; it lands on the step printed below it.

import { chainFrom, format } from "./collatz.js";
import { svg } from "./dom.js";

const FALL = Math.log10(2); // decades lost by halving
const RISE = Math.log10(3); // decades won by tripling, give or take the + 1
const compact = new Intl.NumberFormat("en", { notation: "compact" }).format;

const path = (d, name) => svg("path", { class: name, d });

export const createSounding = (plot, { nameOf }) => {
  const paper = svg("g");
  const trace = svg("g");
  const labels = svg("g");
  const cursor = svg("g");
  plot.append(paper, trace, labels, cursor);

  let chain = null;
  let numbers = [1];
  let box = null; // the scales; see measure()
  let drawn = { rise: "", fall: "", warm: "", cold: "" };
  const strokes = Object.fromEntries(["rise", "fall", "warm", "cold"].map((name) => [name, path("", name)]));
  const lies = svg("g");
  trace.append(strokes.rise, strokes.fall, strokes.warm, strokes.cold, lies);

  const round = (value) => Math.round(value * 10) / 10;
  const x = (i) => round(box.left + i * box.dx);
  const y = (n) => round(box.ground - Math.log10(n) * box.dy);
  const at = (i) => (i === 0 ? chain.seed : chain.hops[i - 1].n);

  // The page has to work out every step to referee anyway, so the paper is cut
  // to size at the start and never has to be rescaled mid-flight.
  const measure = () => {
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    const style = getComputedStyle(plot);
    const margin = (side) => Number.parseFloat(style.getPropertyValue(`--${side}`)) || 0;
    const ground = height - margin("under");
    const left = margin("before");
    const decades = Math.max(Math.log10(Math.max(...numbers)), 2);
    const steps = Math.max(numbers.length - 1, 24);
    const dy = (ground - margin("above")) / decades;
    const dx = (width - left - margin("after")) / steps;
    box = { width, height, ground, left, dy, dx, steps, ticksFrom: Math.max(margin("ticks-from"), 14) };
  };

  const drawPaper = () => {
    const { width, ground, dx, dy, steps, left } = box;
    const top = ground / dy; // decades from the ground to the top edge
    const every = [5, 10, 20, 50, 100].find((s) => s * dx >= 46) ?? 200;
    const lean = (dx * top) / FALL; // how far a falling line travels from top to ground
    const nodes = [];
    const firstLine = -Math.ceil(left / dx / every);
    const lastLine = Math.ceil((width - left + lean) / dx / every);
    for (let k = firstLine; k <= lastLine; k++) {
      const foot = left + k * every * dx;
      const next = foot + every * dx;
      if (k % 2 === 0) nodes.push(path(`M${round(foot)} ${ground}L${round(foot - lean)} 0H${round(next - lean)}L${round(next)} ${ground}Z`, "band"));
      nodes.push(path(`M${round(foot)} ${ground}L${round(foot - lean)} 0`, "halving"));
      nodes.push(path(`M${round(foot)} ${ground}L${round(foot + (dx * top) / RISE)} 0`, "tripling"));
    }
    for (let p = 0; p <= top; p++) {
      const line = ground - p * dy;
      if (p > 0) nodes.push(path(`M0 ${round(line)}H${width}`, "decade"));
      if (line >= box.ticksFrom) nodes.push(svg("text", { class: "tick", x: left - 14, y: round(line) + (p ? 5 : -6), "text-anchor": "end" }, compact(10 ** p)));
    }
    nodes.push(svg("rect", { class: "ground-edge", x: 0, y: ground, width, height: box.height - ground }));
    for (let i = 0; i <= steps; i += every) {
      nodes.push(svg("text", { class: "tick below", x: x(i), y: ground + 18, "text-anchor": "middle" }, String(i)));
    }
    paper.replaceChildren(...nodes);
  };

  // One hop, drawn as weather maps draw fronts: a warm one that rises, with a
  // half circle, or a cold one that falls, with a triangle.
  const addHop = (i) => {
    const [x1, y1, x2, y2] = [x(i - 1), y(at(i - 1)), x(i), y(at(i))];
    const rises = at(i) > at(i - 1);
    drawn[rises ? "rise" : "fall"] += `M${x1} ${y1}L${x2} ${y2}`;
    const size = Math.min(box.dx * 0.42, 7.5);
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (size >= 2.6 && length > size * 3) {
      const [ux, uy] = [((x2 - x1) / length) * size, ((y2 - y1) / length) * size];
      const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
      const from = `M${round(mx - ux)} ${round(my - uy)}`;
      const to = `${round(mx + ux)} ${round(my + uy)}`;
      if (rises) drawn.warm += `${from}A${round(size)} ${round(size)} 0 0 0 ${to}Z`;
      else drawn.cold += `${from}L${round(mx + uy * 1.4)} ${round(my - ux * 1.4)}L${to}Z`;
    }
    const { claimed } = chain.hops[i - 1];
    if (claimed !== undefined) lies.append(svg("path", { class: "lie", d: `M${x2} ${y2 - 8}l7 8l-7 8l-7 -8Z` }));
  };
  const showTrace = () => Object.entries(strokes).forEach(([name, node]) => node.setAttribute("d", drawn[name]));

  const label = (i, text, below = false) => {
    const px = x(i);
    const anchor = px < box.left + 70 ? "start" : px > box.width - 150 ? "end" : "middle";
    return svg("text", { class: "label", x: px, y: y(at(i)) + (below ? 25 : -14), "text-anchor": anchor }, text);
  };

  const drawLabels = () => {
    const last = chain.hops.length;
    let peak = 0;
    for (let i = 1; i <= last; i++) if (at(i) > at(peak)) peak = i;
    const nodes = [svg("circle", { class: "seed", cx: x(0), cy: y(chain.seed), r: 5 })];
    // Room for the seed's own label only when the peak's isn't in the way.
    // An odd seed goes up, so its label goes under it.
    // Before that, the big number is still next to the seed and says the same.
    const odd = chain.seed % 2 === 1;
    if (x(last) - x(0) > 130 && (odd || peak === 0 || x(peak) - x(0) > 190)) nodes.push(label(0, `Seed ${format(chain.seed)}`, odd));
    if (peak > 0 && (last > peak || chain.finished)) {
      nodes.push(label(peak, `Peak ${format(at(peak))}, by ${nameOf(chain.hops[peak - 1].id)}`));
    }
    labels.replaceChildren(...nodes);
  };

  const redraw = () => {
    if (!chain || !plot.clientWidth) return;
    measure();
    drawPaper();
    drawn = { rise: "", fall: "", warm: "", cold: "" };
    lies.replaceChildren();
    for (let i = 1; i <= chain.hops.length; i++) addHop(i);
    showTrace();
    drawLabels();
  };

  return {
    redraw,
    start: (next) => {
      chain = next;
      numbers = chainFrom(next.seed);
      cursor.replaceChildren();
      redraw();
    },
    hop: () => {
      if (!box) return;
      addHop(chain.hops.length);
      showTrace();
      drawLabels();
    },
    // Where hop `i` is on the page, for the stone, the number and the tooltip.
    place: (i) => ({ x: x(i), y: y(at(i)), ground: box.ground, width: box.width }),
    nearest: (px) => Math.min(Math.max(Math.round((px - box.left) / box.dx), 0), chain.hops.length),
    point: (i) => {
      if (i === null) return cursor.replaceChildren();
      const [px, py] = [x(i), y(at(i))];
      cursor.replaceChildren(path(`M${px} 0V${box.ground}`, "crosshair"), svg("circle", { class: "focus-ring", cx: px, cy: py, r: 8 }));
    },
  };
};

// The outline of a whole chain, small, for the famous seeds.
export const silhouette = (seed) => {
  const numbers = chainFrom(seed);
  const top = Math.log10(Math.max(...numbers));
  const points = numbers.map((n, i) => `${round2((i / (numbers.length - 1)) * 100)} ${round2(30 - (Math.log10(n) / top) * 28)}`);
  return svg(
    "svg",
    { viewBox: "0 0 100 31", preserveAspectRatio: "none", "aria-hidden": "true", class: "silhouette" },
    svg("path", { d: `M${points.join("L")}` }),
  );
};
const round2 = (value) => Math.round(value * 100) / 100;
