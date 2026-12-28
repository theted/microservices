// The page: joins the relay (relay.js) to the chart, the log, the table, the
// language cards and what this browser remembers.

import { chainFrom, format, formatMs, MAX_SEED, parseSeed } from "./collatz.js";
import { $, el } from "./dom.js";
import { createBoard, scaleLabels } from "./board.js";
import { createCard } from "./card.js";
import { createRecords, loadRun, recordChains, saveRun } from "./records.js";
import { createRelay } from "./relay.js";
import { createSounding, silhouette } from "./sounding.js";
import { drawStone, layerOf } from "./stone.js";
import { drawTree } from "./tree.js";

const LOG_LIMIT = 80;
const SLOW_AFTER_MS = 600; // say who we're waiting for after this long
const FAMOUS = [
  [27, "climbs to 9,232"],
  [703, "climbs to 250,504"],
  [6171, "the longest, 261 steps"],
  [9663, "the highest, 27,114,424"],
  [5461, "rises once, then only falls"],
  [8192, "never rises at all"],
];

const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
const recall = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const main = async () => {
  const response = await fetch("services.json");
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const services = await response.json();
  const byId = new Map(services.map((service) => [service.id, service]));
  const nameOf = (id) => byId.get(id)?.name ?? id;
  const langButton = (id) => el("button", { type: "button", class: "lang", "data-source": id }, nameOf(id));
  const seedButton = (seed) => el("button", { type: "button", class: "lang", "data-seed": seed }, format(seed));

  const records = createRecords(localStorageOrNothing());
  const sounding = createSounding($("plot"), { nameOf });
  const largestStone = () => (matchMedia("(max-width: 760px)").matches ? 26 : 46);

  let relay = null;
  let picked = null; // the seed somebody chose, which goes in the address bar
  let inspected = null; // the hop under the pointer or the arrow keys, or null
  let waiting = 0;
  let countdown = 0;
  let lookAt = 0; // when the relay looks for running languages again

  // --- The chart, the stone and the number ------------------------------------

  const layersOf = (chain) => chain.hops.map((hop) => layerOf(hop.ms)).join("");
  const numberAt = (chain, i) => (i === 0 ? chain.seed : chain.hops[i - 1].n);

  const describe = (chain, i) => {
    if (i === 0) return `The seed, ${format(chain.seed)}`;
    const { n, id, ms, claimed } = chain.hops[i - 1];
    const lie = claimed === undefined ? "" : `, after it wrongly said ${format(claimed)}`;
    return `Step ${i}: ${format(n)}, from ${nameOf(id)} in ${formatMs(ms)}${lie}`;
  };

  const showHead = () => {
    const { chain } = relay;
    const last = chain.hops.length;
    const spot = sounding.place(last);
    const radius = drawStone($("stone"), { seed: chain.seed, layers: layersOf(chain) }, largestStone(), inspected ? inspected - 1 : null);
    const sky = $("sky");
    sky.style.setProperty("--x", `${spot.x}px`);
    sky.style.setProperty("--y", `${spot.y}px`);
    sky.style.setProperty("--r", `${radius}px`);
    sky.style.setProperty("--ice", String(Math.min(last / 120, 1)));
    $("current").textContent = format(numberAt(chain, last));
    // Keep the number inside the sky, whatever its length and height.
    const readout = $("readout");
    sky.style.setProperty("--read-x", `${Math.min(spot.x + radius + 14, Math.max(spot.width - readout.offsetWidth - 16, 0))}px`);
    sky.style.setProperty("--read-y", `${Math.max(Math.min(spot.y - 44, spot.ground - readout.offsetHeight - 6), 8)}px`);
  };

  const showLine = (...content) => $("last-hop").replaceChildren(...content);

  const showWho = () => {
    clearTimeout(waiting);
    const { chain } = relay;
    const hop = chain.hops.at(-1);
    if (chain.finished) {
      const steps = chain.hops.length;
      showLine(steps ? `${format(chain.seed)} came down in ${steps} ${steps === 1 ? "step" : "steps"}` : "1 is already down");
    } else if (hop) {
      showLine(langButton(hop.id), ` in ${formatMs(hop.ms)}, step ${chain.hops.length}`);
    } else {
      showLine("The seed");
    }
  };

  const showInspected = () => {
    const { chain } = relay;
    const plot = $("plot");
    const tooltip = $("tooltip");
    if (inspected !== null) inspected = Math.min(inspected, chain.hops.length);
    sounding.point(inspected);
    const i = inspected ?? chain.hops.length;
    plot.setAttribute("aria-valuemax", chain.hops.length);
    plot.setAttribute("aria-valuenow", i);
    plot.setAttribute("aria-valuetext", describe(chain, i));
    tooltip.hidden = inspected === null;
    if (inspected === null) return;
    const hop = chain.hops[i - 1];
    tooltip.replaceChildren(
      el("strong", {}, format(numberAt(chain, i))),
      el("span", {}, hop ? `Step ${i}, ${nameOf(hop.id)}, ${formatMs(hop.ms)}` : "The seed"),
      ...(hop?.claimed === undefined ? [] : [el("span", {}, `🚨 It said ${format(hop.claimed)}`)]),
    );
    const spot = sounding.place(i);
    const flip = spot.x + 16 + tooltip.offsetWidth > spot.width - 8;
    tooltip.style.left = `${Math.max(flip ? spot.x - tooltip.offsetWidth - 16 : spot.x + 16, 4)}px`;
    tooltip.style.top = `${Math.max(spot.y - tooltip.offsetHeight - 14, 4)}px`;
  };

  const inspect = (i) => {
    inspected = i;
    showInspected();
    showHead();
  };

  // --- The log ----------------------------------------------------------------

  const logLine = (kind, ...content) => {
    const log = $("log");
    log.prepend(el("li", { class: kind }, ...content));
    while (log.children.length > LOG_LIMIT) log.lastChild.remove();
  };

  // "Go, COBOL and 12 more"
  const listOf = (group) => {
    const named = group.length > 3 ? group.slice(0, 2) : group;
    const parts = named.map(({ id }) => langButton(id));
    if (group.length > 3) parts.push(`${group.length - 2} more`);
    return parts.flatMap((part, i) => (i === 0 ? [part] : [i === parts.length - 1 ? " and " : ", ", part]));
  };

  const logStart = (chain) => logLine("start", "🎲 ", seedButton(chain.seed), " goes up");

  const logHop = (hop) => {
    if (hop.claimed !== undefined) {
      const wrong = ` lied! ${format(hop.from)} → ${format(hop.claimed)}, should be ${format(hop.n)}`;
      return logLine("bad", el("span", {}, "🚨 ", langButton(hop.id), wrong));
    }
    logLine(
      hop.n > hop.from ? "hop rose" : "hop fell",
      el("span", { class: "to" }, format(hop.n)),
      el("span", { class: "by" }, langButton(hop.id)),
      el("span", { class: "ms" }, formatMs(hop.ms)),
    );
  };

  const logFinish = (chain) => {
    const numbers = [chain.seed, ...chain.hops.map((hop) => hop.n)];
    const hops = new Map();
    for (const { id } of chain.hops) hops.set(id, (hops.get(id) ?? 0) + 1);
    const [busiest, most] = [...hops].sort((a, b) => b[1] - a[1])[0] ?? [];
    logLine(
      "finish",
      `🏁 ${format(chain.seed)} came down in ${chain.hops.length} steps, from a peak of ${format(Math.max(...numbers))}`,
      ...(most > 1 ? [". Most hops: ", langButton(busiest), `, ${most}`] : []),
    );
  };

  // --- What came down: the stones on the ground, the tree, the records ---------

  const showGround = (justLanded = false) => {
    const { stones, chains, seeds } = records.all;
    const { longest, highest } = recordChains(seeds);
    $("records").replaceChildren(
      ...(chains
        ? [
            `${format(chains)} ${chains === 1 ? "chain" : "chains"} down in this browser. Longest: `,
            seedButton(longest.seed),
            `, ${longest.steps} steps. Highest: `,
            seedButton(highest.seed),
            `, up to ${format(highest.peak)}.`,
          ]
        : ["Every chain that reaches 1 leaves its hailstone here."]),
    );
    const items = [...stones].reverse().map((stone, i) => {
      const canvas = el("canvas", { "aria-hidden": "true" });
      drawStone(canvas, stone, 34);
      const label = `Run ${format(stone.seed)} again, ${stone.layers.length} steps`;
      const button = el("button", { type: "button", "data-seed": stone.seed, "aria-label": label, title: label }, canvas, el("span", {}, format(stone.seed)));
      return el("li", { class: justLanded && i === 0 && "landed" }, button);
    });
    $("stones").replaceChildren(...items);
  };

  const showTree = () => {
    const { seeds, stones } = records.all;
    const size = drawTree($("tree"), seeds, stones.at(-1)?.seed);
    $("tree-note").textContent = seeds.length
      ? `Every chain that came down here, drawn upwards from 1. Chains that meet share the rest of the way. ` +
        `${format(size)} numbers so far. The newest chain ends in a dot.`
      : "The first chain to reach 1 plants the tree. Later ones branch off where they meet it.";
  };

  // --- The table and the cards --------------------------------------------------

  const board = createBoard({ services, language: records.language, standing: (service) => relay?.standing(service) ?? "ready" });
  const card = createCard({ services, language: records.language, shown: board.shown });

  // --- Trouble ------------------------------------------------------------------

  const showNotice = (...content) => {
    $("notice").replaceChildren(...content);
    $("notice").hidden = content.length === 0;
  };

  const lookAgain = el("button", { type: "button" }, "Look now");
  lookAgain.addEventListener("click", () => relay.retry());
  const nextLook = el("span", { "aria-hidden": "true" });
  const showNextLook = () => {
    const seconds = Math.max(Math.ceil((lookAt - Date.now()) / 1000), 0);
    nextLook.textContent = Number.isFinite(seconds) ? ` Next look in ${seconds} s.` : " Looking now.";
  };

  const showTrouble = (kind, until) => {
    clearInterval(countdown);
    if (!kind) return showNotice();
    showWho(); // nobody is working on it now
    if (kind === "offline") {
      return showNotice(
        el("strong", {}, "The gateway isn't answering."),
        el("p", {}, "Start it with ", el("code", {}, "docker compose up -d"), ". The relay goes on by itself when it's back."),
      );
    }
    lookAt = until;
    showNextLook();
    countdown = setInterval(showNextLook, 1000);
    // Only the countdown changes while it lasts, so the button keeps its focus.
    if (lookAgain.isConnected) return;
    showNotice(
      el("strong", {}, "No language is answering."),
      el("p", {}, el("code", {}, "docker compose ps"), " shows which containers are running.", nextLook),
      lookAgain,
    );
  };

  // --- The relay ------------------------------------------------------------------

  const on = {
    start: (chain) => {
      const url = new URL(location.href);
      if (picked === chain.seed) url.searchParams.set("seed", chain.seed);
      else url.searchParams.delete("seed");
      picked = null;
      history.replaceState(null, "", url);
      if (document.activeElement !== $("seed")) $("seed").value = chain.seed;
      inspected = null;
      sounding.start(chain);
      logStart(chain);
      chain.hops.forEach(logHop); // only after a reload
      showWho();
      showInspected();
      showHead();
    },
    asking: (service) => {
      clearTimeout(waiting);
      waiting = setTimeout(() => showLine("Waiting for ", langButton(service.id)), SLOW_AFTER_MS);
    },
    hop: (hop) => {
      records.addHop(hop.id, hop.ms, hop.claimed !== undefined);
      sounding.hop();
      logHop(hop);
      board.update(hop.id);
      showWho();
      showInspected();
      showHead();
    },
    down: (service, reason, until) => {
      records.addFailure(service.id);
      const rest = Math.round((until - Date.now()) / 1000);
      const what = relay.standing(service) === "absent" ? " isn't running" : ` sits out ${rest} s: ${reason}`;
      logLine("bad", el("span", {}, "💀 ", langButton(service.id), what));
      board.update(service.id);
      showTeam();
    },
    rollCall: ({ gone, back }) => {
      if (gone.length) logLine("bad", el("span", {}, "💀 ", ...listOf(gone), gone.length === 1 ? " isn't running" : " aren't running"));
      if (back.length) logLine("start", el("span", {}, "👋 ", ...listOf(back), back.length === 1 ? " joins" : " join"));
      [...gone, ...back].forEach(({ id }) => board.update(id));
      showTeam();
    },
    finish: (chain) => {
      logFinish(chain);
      records.addChain(chain.seed, layersOf(chain));
      records.save();
      sounding.redraw();
      showWho();
      showGround(true);
      showTree();
      board.arrange();
      $("live").textContent = `${format(chain.seed)} came down to 1 in ${chain.hops.length} steps.`;
    },
    trouble: showTrouble,
  };

  relay = createRelay({ services, on });

  const showPaused = () => ($("toggle").textContent = relay.paused ? "Go on" : "Pause");
  const pick = (seed) => {
    picked = seed;
    relay.start(seed);
    showPaused();
    help("");
  };
  const help = (text) => ($("seed-help").textContent = text);

  // --- Controls -------------------------------------------------------------------

  $("toggle").addEventListener("click", () => {
    relay.paused = !relay.paused;
    showPaused();
  });
  $("step").addEventListener("click", () => {
    relay.step();
    showPaused();
  });
  $("seed-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const seed = parseSeed($("seed").value);
    if (seed) pick(seed);
    else help(`A seed is a whole number from 1 to ${format(MAX_SEED)}, so that languages with 32-bit numbers can keep up.`);
  });
  $("reseed").addEventListener("click", () => {
    relay.start();
    showPaused();
    help("");
  });
  $("copy-link").addEventListener("click", async () => {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set("seed", relay.chain.seed);
    try {
      await navigator.clipboard.writeText(url);
      help(`Copied a link that starts at ${format(relay.chain.seed)}.`);
    } catch {
      history.replaceState(null, "", url);
      help("The browser wouldn't copy it, so the link is in the address bar.");
    }
  });

  const delay = $("delay");
  delay.value = recall("hailstone.delay") ?? delay.value;
  const applyDelay = () => {
    relay.delay = Number(delay.value);
    $("delay-out").textContent = `${delay.value} ms`;
    // The number glides to its next place, but never slower than the relay.
    $("sky").style.setProperty("--glide", `${Math.min(Number(delay.value) * 0.6, 260)}ms`);
  };
  delay.addEventListener("input", () => {
    applyDelay();
    remember("hailstone.delay", delay.value);
  });
  applyDelay();

  $("famous").replaceChildren(
    ...FAMOUS.map(([seed, what]) =>
      el(
        "li",
        {},
        el("button", { type: "button", "data-seed": seed }, silhouette(seed), el("strong", {}, format(seed)), el("span", {}, what)),
      ),
    ),
  );

  const plot = $("plot");
  const hopUnder = (event) => sounding.nearest(event.clientX - plot.getBoundingClientRect().left);
  const openInspected = (i) => {
    const id = relay.chain.hops[i - 1]?.id;
    if (id) card.open(id);
  };
  plot.addEventListener("pointermove", (event) => inspect(hopUnder(event)));
  plot.addEventListener("pointerleave", () => inspect(null));
  plot.addEventListener("click", (event) => openInspected(hopUnder(event)));
  plot.addEventListener("blur", () => inspect(null));
  plot.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const last = relay.chain.hops.length;
    const from = inspected ?? last;
    const to = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, PageDown: from - 10, PageUp: from + 10, Home: 0, End: last }[event.key];
    if (to !== undefined) inspect(Math.min(Math.max(to, 0), last));
    else if (event.key === "Escape") inspect(null);
    else if (event.key === "Enter") openInspected(from);
    else if (event.key === " ") $("toggle").click();
    else return;
    event.preventDefault();
  });

  // Which kinds of language to show, and whether only those run.
  const only = $("only");
  let tier = null;
  const chips = [null, ...board.tiers].map((name) => {
    const count = name ? services.filter((service) => service.tier === name).length : services.length;
    const chip = el("button", { type: "button", "aria-pressed": String(name === null) }, name ?? "All", " ", el("span", {}, String(count)));
    chip.addEventListener("click", () => {
      tier = name;
      chips.forEach((other) => other.setAttribute("aria-pressed", String(other === chip)));
      board.filter({ tier });
      applyTeam();
    });
    return chip;
  });
  const team = () => (only.checked ? services.filter((service) => service.tier === tier) : services);
  // How many really take part, which is fewer when containers are stopped.
  const showTeam = () => {
    const present = team().filter((service) => relay.standing(service) !== "absent");
    const count = present.length || team().length; // with nobody there, the notice says so
    const languages = `${count} ${count === 1 ? "language" : "languages"}${only.checked ? ` (${tier})` : ""}`;
    $("language-count").textContent = count === 1 ? `${languages} hands` : `${languages} pass`;
  };
  const applyTeam = () => {
    if (!tier) only.checked = false;
    $("only-label").hidden = !tier;
    $("only-text").textContent = "Let only these run the relay";
    relay.team = team();
    showTeam();
  };
  $("tiers").replaceChildren(...chips);
  only.addEventListener("change", applyTeam);
  $("filter").addEventListener("input", (event) => board.filter({ text: event.target.value }));

  let sure = 0;
  $("forget").addEventListener("click", (event) => {
    const button = event.currentTarget;
    if (!sure) {
      button.textContent = "Forget everything? Press again to confirm";
      sure = setTimeout(() => {
        sure = 0;
        button.textContent = "Forget this browser's records";
      }, 4000);
      return;
    }
    clearTimeout(sure);
    sure = 0;
    button.textContent = "Forget this browser's records";
    records.clear();
    showAll();
  });

  // Any language name opens its card; any seed runs again.
  document.addEventListener("click", (event) => {
    const source = event.target.closest("[data-source]");
    const seed = event.target.closest("[data-seed]");
    if (source) card.open(source.dataset.source);
    else if (seed) {
      pick(Number(seed.dataset.seed));
      scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  });
  const openLinked = () => card.open(location.hash.slice(1));
  addEventListener("hashchange", openLinked);

  // --- Keeping up to date --------------------------------------------------------

  const showAll = () => {
    board.updateAll();
    board.arrange(true);
    showGround();
    showTree();
  };
  const redraw = () => {
    if (!relay.chain) return;
    sounding.redraw();
    showInspected();
    showHead();
    showGround();
    showTree();
  };
  let resizing = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(redraw);
  }).observe($("sky"));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  document.fonts?.ready.then(redraw);

  setInterval(() => {
    board.arrange();
    board.refreshDown();
  }, 1500);
  setInterval(() => records.save(), 10_000);
  addEventListener("pagehide", () => {
    records.save();
    saveRun(sessionStorageOrNothing(), relay.chain, relay.paused);
  });

  $("runs-head").append(...scaleLabels());

  // --- Go --------------------------------------------------------------------------

  const asked = new URLSearchParams(location.search).get("seed");
  const linked = parseSeed(asked);
  const saved = loadRun(sessionStorageOrNothing());
  const linkedCard = location.hash;
  applyTeam();
  picked = linked;
  if (saved && saved.hops.length < chainFrom(saved.seed).length - 1 && (!linked || linked === saved.seed)) {
    relay.resume(saved.seed, saved.hops);
    if (saved.paused) relay.paused = true;
  } else {
    relay.start(linked ?? undefined);
  }
  if (asked !== null && !linked) help(`The link asked for a seed that isn't a whole number from 1 to ${format(MAX_SEED)}, so this one is random.`);
  showPaused();
  showAll();
  if (linkedCard) card.open(linkedCard.slice(1));
  relay.run();
};

// Reading `localStorage` itself can throw when the browser blocks it.
const localStorageOrNothing = () => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
const sessionStorageOrNothing = () => {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
};

main().catch((error) => {
  console.error(error);
  $("notice").hidden = false;
  $("notice").replaceChildren(
    el("strong", {}, "The page couldn't start."),
    el("p", {}, `services.json, the list of languages, didn't load or didn't make sense (${error.message}). Reload to try again.`),
  );
});
