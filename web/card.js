// A language's own page: when it's from, how fast it runs here, and its code.

import { format, formatMs, step } from "./collatz.js";
import { $, el, svg } from "./dom.js";
import { along, average, drawRuns, scaleLabels } from "./board.js";
import { askGateway } from "./relay.js";

const LARGEST_N = 2 ** 32 - 1; // what the runner takes

// Languages for the files around the program; the program itself uses the
// `hl` of services.json.
const HL_BY_FILE = [
  [/^Dockerfile$/, "dockerfile"],
  [/\.go$/, "go"],
  [/\.(sh|bash)$|^serve$/, "bash"],
  [/\.js$/, "javascript"],
  [/\.(cs|fs|vb)proj$/, "xml"],
  [/\.json$/, "json"],
];

// highlight.js and its grammars load when a card first needs them. Without
// them the code shows in one colour.
const highlighterFor = async (language) => {
  if (!language) return null;
  try {
    const { default: hljs } = await import("./vendor/highlight/core.min.js");
    if (!hljs.getLanguage(language)) {
      const grammar = await import(`./vendor/highlight/languages/${language}.min.js`);
      hljs.registerLanguage(language, grammar.default);
    }
    return hljs;
  } catch {
    return null;
  }
};

// The language's own file comes first; everything that only gets it running
// (helper scripts, project files, the Dockerfile, the shared runner) is plumbing.
const sourceFiles = async (service) => {
  const response = await fetch(`/src/services/${service.id}/`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const names = (await response.json()).filter((entry) => entry.type === "file").map((entry) => entry.name);
  const helpers = names.filter((name) => name !== service.source && name !== "Dockerfile").sort();
  const inFolder = (name) => ({ name, path: `services/${service.id}/${name}`, plumbing: true });
  return [
    { name: service.source, path: `services/${service.id}/${service.source}` },
    ...helpers.map(inFolder),
    ...(names.includes("Dockerfile") ? [inFolder("Dockerfile")] : []),
    { name: "runner/main.go", path: "runner/main.go", plumbing: true },
  ];
};

// In Whitespace the blank characters are the program, so draw them.
const visibleWhitespace = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/ /g, '<span class="ws">·</span>')
    .replace(/\t/g, '<span class="ws">→</span>')
    .replace(/\n/g, '<span class="ws">↵</span>\n');

const ordinal = (n) => {
  const suffix = { one: "st", two: "nd", few: "rd", other: "th" };
  return `${n}${suffix[new Intl.PluralRules("en", { type: "ordinal" }).select(n)]}`;
};

export const createCard = ({ services, language, shown }) => {
  const dialog = $("source");
  const byId = new Map(services.map((service) => [service.id, service]));
  let service = null;
  let files = [];
  let tabs = [];
  let request = 0; // the newest file asked for; older answers are ignored
  let asking = new AbortController();

  const showTimes = () => {
    const kept = language(service.id);
    const strip = $("source-runs");
    drawRuns(strip, kept);
    const timed = services.filter(({ id }) => language(id).hops > 0);
    // Everybody else's averages behind it, to see where this one sits.
    const others = timed.filter((other) => other !== service).map(({ id }) => `M${along(average(language(id))).toFixed(2)} 7V13`);
    strip.prepend(svg("path", { class: "others", d: others.join("") }));
    if (!kept.hops) {
      $("source-times").textContent = "It hasn't had the number yet in this browser.";
      return;
    }
    const place = timed.filter(({ id }) => average(language(id)) < average(kept)).length + 1;
    const hops = kept.hops === 1 ? "1 hop" : `${format(kept.hops)} hops`;
    $("source-times").textContent =
      `${hops}, ${formatMs(average(kept))} on average, from ${formatMs(kept.min)} to ${formatMs(kept.max)}. ` +
      `${ordinal(place)} of the ${timed.length} timed here.`;
  };

  const showFile = async (index) => {
    const file = files[index];
    const mine = ++request;
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    const isPicture = file.name.endsWith(".png");
    const code = $("source-code");
    const gutter = $("source-gutter");
    code.className = "";
    code.textContent = "Loading…";
    gutter.textContent = "";
    gutter.hidden = isPicture;
    $("source-body").scrollTo(0, 0);
    const url = `/src/${file.path.split("/").map(encodeURIComponent).join("/")}`;

    // Piet programs are pictures: show the picture, big and sharp.
    if (isPicture) {
      code.replaceChildren(el("img", { class: "program-image", src: url, alt: `${file.name}, a Piet program` }));
      return;
    }

    let text;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      text = (await response.text()).replace(/\n$/, "");
    } catch {
      if (mine === request) code.textContent = `Couldn't load ${file.name}. Is the gateway running?`;
      return;
    }
    const basename = file.name.split("/").pop();
    const grammar = file.plumbing ? HL_BY_FILE.find(([pattern]) => pattern.test(basename))?.[1] : service.hl;
    const hljs = await highlighterFor(grammar);
    if (mine !== request) return;

    gutter.textContent = text.split("\n").map((_, i) => i + 1).join("\n");
    if (basename.endsWith(".ws")) {
      code.className = "whitespace";
      code.innerHTML = visibleWhitespace(text);
    } else if (hljs) {
      code.innerHTML = hljs.highlight(text, { language: grammar, ignoreIllegals: true }).value;
    } else {
      code.textContent = text;
    }
  };

  const showTabs = () => {
    tabs = files.map((file, i) => {
      const tab = el("button", { type: "button", role: "tab", class: file.plumbing ? "tab plumbing" : "tab", "aria-controls": "source-body" }, file.name);
      tab.addEventListener("click", () => showFile(i));
      return tab;
    });
    const first = files.findIndex((file) => file.plumbing);
    const label = el("span", { class: "tabs-label", role: "presentation" }, "Plumbing:");
    $("source-tabs").replaceChildren(...tabs.flatMap((tab, i) => (i === first ? [label, tab] : [tab])));
  };

  const open = async (id) => {
    if (!byId.has(id)) return;
    service = byId.get(id);
    const opened = service;
    $("source-title").textContent = service.name;
    $("source-meta").textContent = `${service.tier}, from ${service.year}`;
    $("source-blurb").textContent = service.blurb;
    $("ask-answer").textContent = "";
    asking.abort();
    showTimes();
    files = [{ name: service.source, path: `services/${id}/${service.source}` }];
    showTabs();
    showFile(0);
    history.replaceState(null, "", `#${id}`);
    if (!dialog.open) dialog.showModal();
    try {
      const all = await sourceFiles(service);
      if (service !== opened) return;
      files = all;
      const focused = tabs.includes(document.activeElement);
      showTabs();
      tabs.forEach((tab, i) => {
        tab.setAttribute("aria-selected", String(i === 0));
        tab.tabIndex = i === 0 ? 0 : -1;
      });
      if (focused) tabs[0].focus();
    } catch {
      // The main file is all we can show; its tab is already there.
    }
  };

  const move = (by) => {
    const ids = shown().includes(service.id) ? shown() : services.map(({ id }) => id);
    open(ids[(ids.indexOf(service.id) + by + ids.length) % ids.length]);
  };

  const ask = async () => {
    const n = Number($("ask-n").value.replace(/[\s,]/g, ""));
    const answer = $("ask-answer");
    if (!Number.isInteger(n) || n < 1 || n > LARGEST_N) {
      answer.textContent = `Use a whole number from 1 to ${format(LARGEST_N)}.`;
      return;
    }
    asking.abort();
    asking = new AbortController();
    const { signal } = asking;
    answer.textContent = "Running…";
    const result = await askGateway(service, n, signal);
    if (signal.aborted) return;
    if (result.offline) answer.textContent = "The gateway isn't answering.";
    else if (result.error) answer.textContent = `No answer: ${result.error}.`;
    else if (result.answer === step(n)) answer.textContent = `${format(result.answer)}, in ${formatMs(result.ms)}.`;
    else answer.textContent = `🚨 ${format(result.answer)}. That's wrong: it should be ${format(step(n))}.`;
  };

  $("source-scale").append(...scaleLabels());
  $("ask").addEventListener("submit", (event) => {
    event.preventDefault();
    ask();
  });
  $("source-previous").addEventListener("click", () => move(-1));
  $("source-next").addEventListener("click", () => move(1));
  $("source-close").addEventListener("click", () => dialog.close());
  $("source-tabs").addEventListener("keydown", (event) => {
    const from = tabs.indexOf(document.activeElement);
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (from < 0 || to === undefined) return;
    event.preventDefault();
    const index = (to + tabs.length) % tabs.length;
    showFile(index);
    tabs[index].focus();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close(); // a click on the backdrop
  });
  dialog.addEventListener("close", () => {
    asking.abort();
    request += 1;
    history.replaceState(null, "", location.pathname + location.search);
  });

  return { open };
};
