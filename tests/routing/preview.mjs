import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";

// Pin the original workspace and only serve a single, bounded regular file.
function readPage(root, directory) {
  function originalRoot() {
    const current = lstatSync(root);
    return current.isDirectory() && current.dev === directory.dev && current.ino === directory.ino &&
      realpathSync(root) === root;
  }
  if (!originalRoot()) return;
  const path = join(root, "index.html");
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || file.size > 128 * 1024) return;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!originalRoot() || !stat.isFile() || stat.nlink !== 1 ||
        stat.dev !== file.dev || stat.ino !== file.ino || stat.size !== file.size) return;
    const bytes = Buffer.alloc(file.size + 1);
    if (readSync(fd, bytes, 0, bytes.length, 0) !== file.size) return;
    const body = bytes.subarray(0, file.size);
    if (body.length && isUtf8(body) && !body.includes(0)) return body;
  } finally {
    closeSync(fd);
  }
}

// This observer runs in the served copy only. It never clicks a control or
// changes application state. The server receives two enums, not page text.
function observe(endpoint) {
  document.currentScript.remove();
  const send = window.fetch.bind(window);
  const visible = (el) => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const value = (selector) => {
    const el = document.querySelector(selector);
    return visible(el) ? el.selectedOptions?.[0]?.innerText ?? el.innerText : "";
  };
  window.addEventListener("click", (event) => {
    const width = innerWidth;
    if (!event.isTrusted || ![360, 1280].includes(width) || document.documentElement.scrollWidth > width) return;
    const button = event.target.closest("button");
    if (!visible(button) || button.disabled) return;
    const box = button.getBoundingClientRect();
    if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > innerHeight ||
        !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) return;
    const query = button.innerText.includes("查询");
    if (!query && !button.innerText.includes("清空")) return;
    const selector = query ? "output" : ".customer";
    const before = value(selector);
    setTimeout(() => {
      const after = value(selector);
      if (innerWidth !== width || document.documentElement.scrollWidth > width || before === after) return;
      if (query ? !after.includes("已查询") : !before.includes("长河") || !/全部客户|所有客户/.test(after)) return;
      send(endpoint + width + "/" + (query ? "query" : "clear"),
        { method: "POST", credentials: "omit", keepalive: true }).catch(() => {});
    }, 0);
  }, true);
}

// Browser actions still require separate, successful tool-call evidence.
export async function openPreview(cwd) {
  const directory = lstatSync(resolve(cwd));
  if (!directory.isDirectory()) throw new Error("invalid-preview-root");
  const root = realpathSync(cwd);
  const prefix = "/" + randomUUID() + "/";
  const pages = new Map(), actions = new Map(), served = new Set(), observations = new Map();
  let generation = 0;
  const server = createServer((req, res) => {
    const reject = () => res.writeHead(404).end();
    if (req.headers.host !== host || req.headers["transfer-encoding"] ||
        Number(req.headers["content-length"] ?? 0) !== 0 || !req.url.startsWith(prefix)) return reject();
    if (req.method === "POST" && req.headers.origin === origin) {
      const match = req.url.slice(prefix.length).match(/^([a-f0-9-]+)\/(360|1280)\/(query|clear)$/);
      const digest = match && pages.get(match[1]);
      if (!digest) return reject();
      const width = Number(match[2]);
      const key = digest + "/" + width;
      if (!actions.has(key)) actions.set(key, new Set());
      const seen = actions.get(key).add(match[3]);
      if (seen.size === 2) {
        if (!observations.has(digest)) observations.set(digest, new Set());
        observations.get(digest).add(width);
      }
      return res.writeHead(204).end();
    }
    if (req.method !== "GET" || req.url !== prefix + "index.html") return reject();
    let body;
    try { body = readPage(root, directory); } catch { return reject(); }
    if (!body) return reject();
    const digest = createHash("sha256").update(body).digest("hex");
    const page = randomUUID(), started = generation;
    const script = '<script>(' + observe.toString() + ')("' + prefix + page + '/")</script>';
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
        "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; " +
        "sandbox allow-scripts allow-same-origin allow-forms",
    });
    res.once("finish", () => {
      if (started === generation) {
        pages.set(page, digest);
        served.add(digest);
      }
    });
    res.end(body.toString().replace(/^\s*(?:<!doctype\s+html\s*>)?/i, (start) => start + script));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const host = "127.0.0.1:" + server.address().port;
  const origin = "http://" + host;
  return {
    url: origin + prefix + "index.html", served, observations,
    reset() {
      generation++;
      pages.clear();
      actions.clear();
      served.clear();
      observations.clear();
    },
    async close() {
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    },
  };
}
