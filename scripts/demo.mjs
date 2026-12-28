#!/usr/bin/env node
// Try the web client without Docker: one small server that stands in for the
// gateway and all the languages. It does the arithmetic itself and makes up the
// run times, so the client looks and behaves as it would with real containers.
//
//   node scripts/demo.mjs                          http://127.0.0.1:8090
//   node scripts/demo.mjs --port 9000              another port
//   node scripts/demo.mjs --down cobol,perl        two stopped containers
//   node scripts/demo.mjs --down all               nobody answers
//   node scripts/demo.mjs --slow java --lie forth  Java takes 5 s, Forth is always wrong
//   node scripts/demo.mjs --calm                   no random mistakes or failures

import { createServer } from "node:http";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    port: { type: "string", default: "8090" },
    down: { type: "string", default: "" },
    slow: { type: "string", default: "" },
    lie: { type: "string", default: "" },
    calm: { type: "boolean", default: false },
  },
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const listed = (text, id) => text === "all" || text.split(",").includes(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Made-up but believable milliseconds for one run on an idle machine.
const TYPICAL_MS = new Map(
  Array.from(
    `go 0.9 python 14 php 16 csharp 45 typescript 12 javascript 38 rust 0.7 java 36 kotlin 38 c 0.6
  cpp 0.8 ruby 52 perl 3 bash 2 lua 1.2 swift 3 zig 0.6 dart 2.2 julia 170 r 95 elixir 230 erlang 150
  ocaml 0.9 fsharp 60 powershell 260 nim 0.7 crystal 1.4 d 1 tcl 3 objc 1.6 arnoldc 34 lolcode 1.1
  shakespeare 1.8 brainfuck 1 befunge 1.2 whitespace 42 intercal 8 rockstar 22 emojicode 1.5 piet 3
  ook 4 vyxal 85 jelly 92 golfscript 58 cobol 2 fortran 0.8 c64basic 5 forth 4 pascal 0.5 algol68 6
  ada 0.9 logo 3 dc 0.9 rexx 2.4 vbnet 46 mos6502 0.8 algol60 0.7 snobol4 2 tex 28 sql 2.1 gawk 1.9
  jq 3.2 sed 1.4 postscript 41 vim 13 spreadsheet 110 nix 31 opentofu 62 m4 1 typst 26 gnuplot 15
  maxima 88 ansible 370 prolog 24 apl 14 asm 0.5 haskell 1.5 wat 9 raku 97 uiua 11 lean 3.4 sml 5.5
  riscv 2.8 j 7 k 1.6 factor 61 elisp 33 guile 15 babashka 13 racket 90 commonlisp 72 janet 2 hy 64
  fennel 3 picolisp 2.6`.matchAll(/(\S+) ([\d.]+)/g),
    ([, id, ms]) => [id, Number(ms)],
  ),
);

// A number in [0, 1) that depends only on the words given (FNV-1a, then a final
// mix), so the same question always gets the same answer in the same time.
const chance = (...words) => {
  let hash = 2166136261;
  for (const char of words.join("/")) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
};

const answer = async (id, method, query, response) => {
  if (listed(options.down, id) || !TYPICAL_MS.has(id)) return send(response, 502, "text/html", "<h1>502 Bad Gateway</h1>");
  if (method === "HEAD") return send(response, 204, "text/plain", "");
  if (!/^[0-9]{1,10}$/.test(query) || Number(query) === 0) {
    return send(response, 400, "text/plain", "need ?n=<positive integer>\n");
  }
  const n = Number(query);
  const wobble = 0.8 + 0.5 * chance("ms", id, n) + (chance("hiccup", id, n) > 0.97 ? 2 : 0);
  const ms = listed(options.slow, id) ? 5000 : TYPICAL_MS.get(id) * wobble;
  await sleep(ms);
  if (!options.calm && chance("crash", id, n) < 1 / 90) return send(response, 500, "text/plain", "the program failed: exit status 1\n");
  const right = n % 2 ? 3 * n + 1 : n / 2;
  const wrong = listed(options.lie, id) || (!options.calm && chance("lie", id, n) < 1 / 90);
  send(response, 200, "text/plain", String(wrong ? right - 1 : right), { "Server-Timing": `run;dur=${ms.toFixed(2)}` });
};

const send = (response, status, type, body, headers = {}) => {
  response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
  response.end(body);
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

// A path inside `folder`, or null when the request tries to leave it.
const inside = (folder, path) => {
  const full = normalize(join(folder, path));
  return full === folder || full.startsWith(folder + sep) ? full : null;
};

const serveFile = async (response, path, asText) => {
  try {
    const type = asText && extname(path) !== ".png" ? "text/plain; charset=utf-8" : TYPES[extname(path)];
    send(response, 200, type ?? "application/octet-stream", await readFile(path));
  } catch {
    send(response, 404, "text/plain", "not found\n");
  }
};

// The code viewer's files, with folder listings in the shape nginx's autoindex gives.
const serveSource = async (response, path) => {
  const top = path.split("/")[0];
  const full = ["services", "runner"].includes(top) ? inside(join(ROOT, top), path.slice(top.length + 1)) : null;
  const info = full && (await stat(full).catch(() => null));
  if (!info) return send(response, 404, "text/plain", "not found\n");
  if (!info.isDirectory()) return serveFile(response, full, true);
  const entries = await readdir(full, { withFileTypes: true });
  const listing = entries.map((entry) => ({ name: entry.name, type: entry.isDirectory() ? "directory" : "file" }));
  send(response, 200, "application/json", JSON.stringify(listing));
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://demo");
    const path = decodeURIComponent(url.pathname);
    const service = path.match(/^\/svc\/([a-z0-9-]+)\/$/);
    if (service) return await answer(service[1], request.method, url.searchParams.get("n") ?? "", response);
    if (path.startsWith("/src/")) return await serveSource(response, path.slice(5));
    const file = inside(join(ROOT, "web"), path.endsWith("/") ? `${path}index.html` : path);
    if (!file) return send(response, 404, "text/plain", "not found\n");
    if (!file.endsWith("index.html")) return await serveFile(response, file);
    // The page says that the times are made up.
    const html = await readFile(file, "utf8");
    send(response, 200, TYPES[".html"], html.replace("<html ", "<html data-demo "));
  } catch (error) {
    send(response, error instanceof URIError ? 400 : 500, "text/plain", `${error.message}\n`);
  }
});

server.listen(Number(options.port), "127.0.0.1", () => {
  console.log(`Hailstone Relay, without the containers: http://127.0.0.1:${server.address().port}`);
  console.log("The run times are made up. Stop it with Ctrl+C.");
});
