// The table of languages: who is fastest, who failed, who got it wrong.

import { format, formatMs } from "./collatz.js";
import { $, el, svg } from "./dom.js";

// Run times span four decades, so they share one log axis: 0.2 ms to 2 s.
const [LOW, HIGH] = [0.2, 2000];
export const along = (ms) =>
  Math.min(Math.max((Math.log(ms / LOW) / Math.log(HIGH / LOW)) * 100, 0.5), 99.5);

const MARKS = [1, 10, 100, 1000];
const scaleLines = () => svg("path", { class: "scale", d: MARKS.map((ms) => `M${along(ms).toFixed(2)} 0V20`).join("") });
export const scaleLabels = () =>
  MARKS.map((ms) => {
    const label = el("span", { class: "scale-label", "aria-hidden": "true" }, ms < 1000 ? `${ms} ms` : "1 s");
    label.style.left = `${along(ms)}%`;
    return label;
  });

// The last runs as ticks, fastest to slowest as a line, and the average as a dot.
export const drawRuns = (node, { hops, total, min, max, last }) => {
  if (!hops) return node.replaceChildren(scaleLines());
  const ticks = last.map((ms) => `M${along(ms).toFixed(2)} 5V15`).join("");
  node.replaceChildren(
    scaleLines(),
    svg("path", { class: "range", d: `M${along(min).toFixed(2)} 10H${along(max).toFixed(2)}` }),
    svg("path", { class: "runs", d: ticks }),
    svg("path", { class: "average", d: `M${along(total / hops).toFixed(2)} 10h0` }),
  );
};

export const average = ({ hops, total }) => (hops ? total / hops : Infinity);

const STANDING = { ready: "", resting: " sits out", absent: " isn't running" };

export const createBoard = ({ services, language, standing }) => {
  const body = $("board");
  const tiers = [...new Set(services.map((service) => service.tier))];
  let sort = { key: "average", down: false };
  let tier = null;
  let text = "";

  const rows = services.map((service) => {
    const cells = {
      hops: el("td", { class: "num hops" }),
      average: el("td", { class: "num average" }),
      failures: el("td", { class: "num few" }),
      lies: el("td", { class: "num few" }),
    };
    const strip = svg("svg", { class: "strip", viewBox: "0 0 100 20", preserveAspectRatio: "none", "aria-hidden": "true" });
    const name = el("button", { type: "button", class: "lang", "data-source": service.id }, service.name);
    const state = el("span", { class: "standing" });
    const row = el(
      "tr",
      {},
      el("th", { scope: "row" }, name, state),
      el("td", { class: "num year" }, String(service.year)),
      el("td", { class: "tier" }, service.tier),
      cells.hops,
      el("td", { class: "runs-cell" }, strip),
      cells.average,
      cells.failures,
      cells.lies,
    );
    return { service, row, state, cells, strip };
  });
  const byId = new Map(rows.map((entry) => [entry.service.id, entry]));

  const values = {
    name: () => 0,
    year: ({ service }) => service.year,
    tier: ({ service }) => tiers.indexOf(service.tier),
    hops: ({ service }) => language(service.id).hops,
    average: ({ service }) => average(language(service.id)),
    failures: ({ service }) => language(service.id).failures,
    lies: ({ service }) => language(service.id).lies,
  };

  const update = (id) => {
    const { service, row, state, cells, strip } = byId.get(id);
    const kept = language(id);
    const now = standing(service);
    cells.hops.textContent = format(kept.hops);
    cells.average.textContent = kept.hops ? formatMs(average(kept)) : "–";
    cells.failures.textContent = format(kept.failures);
    cells.lies.textContent = format(kept.lies);
    cells.failures.classList.toggle("none", kept.failures === 0);
    cells.lies.classList.toggle("none", kept.lies === 0);
    state.textContent = STANDING[now];
    row.classList.toggle("down", now !== "ready");
    drawRuns(strip, kept);
  };

  const order = () => {
    const value = values[sort.key];
    const sorted = [...rows].sort((a, b) => {
      const [first, second] = sort.down ? [value(b), value(a)] : [value(a), value(b)];
      return first === second ? a.service.name.localeCompare(b.service.name) : first - second;
    });
    return sort.key === "name" && sort.down ? sorted.reverse() : sorted;
  };

  // Rows move only when nobody is pointing at them or tabbing through them.
  const inUse = () => body.matches(":hover") || body.contains(document.activeElement);
  const arrange = (now = false) => {
    if (!now && inUse()) return;
    order().forEach(({ row }, i) => {
      if (body.children[i] !== row) body.insertBefore(row, body.children[i] ?? null);
    });
  };

  const filter = () => {
    const wanted = text.trim().toLowerCase();
    let shown = 0;
    for (const { service, row } of rows) {
      const fits = (!tier || service.tier === tier) && `${service.name} ${service.tier} ${service.year}`.toLowerCase().includes(wanted);
      row.hidden = !fits;
      if (fits) shown += 1;
    }
    $("board-empty").hidden = shown > 0;
  };

  const headers = [...document.querySelectorAll("[data-sort]")];
  const showSort = () => {
    for (const button of headers) {
      const active = button.dataset.sort === sort.key;
      button.closest("th").setAttribute("aria-sort", active ? (sort.down ? "descending" : "ascending") : "none");
    }
  };
  for (const button of headers) {
    button.addEventListener("click", () => {
      const key = button.dataset.sort;
      const mostFirst = ["hops", "failures", "lies"].includes(key);
      sort = { key, down: sort.key === key ? !sort.down : mostFirst };
      showSort();
      arrange(true);
    });
  }

  body.replaceChildren(...rows.map(({ row }) => row));
  showSort();

  return {
    tiers,
    update,
    updateAll: () => rows.forEach(({ service }) => update(service.id)),
    arrange,
    // Marks who comes back from a failure as time passes.
    refreshDown: () => rows.filter(({ row }) => row.classList.contains("down")).forEach(({ service }) => update(service.id)),
    filter: (change) => {
      if ("tier" in change) tier = change.tier;
      if ("text" in change) text = change.text;
      filter();
    },
    // The languages in the order the table shows them now.
    shown: () => [...body.children].filter((row) => !row.hidden).map((row) => row.querySelector("[data-source]").dataset.source),
  };
};
