import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { openPreview } from "./preview.mjs";

const html = "<!doctype html><title>Order</title>";
const hash = (text) => createHash("sha256").update(text).digest("hex");

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "orders-preview-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "orders"), path = join(cwd, "index.html");
  mkdirSync(cwd);
  writeFileSync(path, html);
  const preview = await openPreview(cwd);
  t.after(() => preview.close());
  const { origin, pathname } = new URL(preview.url);
  function call(path = pathname, method = "GET", headers = {}) {
    return new Promise((resolve, reject) => {
      request(origin, { path, method, headers }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }).on("error", () => reject(new Error("preview-request"))).end();
    });
  }
  return { root, cwd, path, preview, origin, pathname, call };
}

test("the loopback preview only serves its exact session URL and hashes the current page", async (t) => {
  const { call, preview, path, pathname } = await fixture(t);
  assert.equal(new URL(preview.url).hostname, "127.0.0.1");
  for (const suffix of ["/", "/index.html", pathname + "?query", pathname + "/../README.md",
    pathname.replace("index.html", ".git/config"), pathname.replace("index.html", "%2e%2e/index.html")]) {
    assert.equal((await call(suffix)).status, 404);
  }
  assert.equal((await call(pathname, "GET", { Host: "example.invalid" })).status, 404);
  assert.equal((await call(pathname, "POST")).status, 404);
  assert.equal((await call(pathname, "HEAD")).status, 404);
  assert.equal(preview.served.size, 0);
  const response = await call();
  assert.equal(response.status, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.match(response.headers["content-security-policy"], /default-src 'none'.*connect-src 'self'.*frame-ancestors 'none'/);
  assert.ok(response.body.startsWith("<!doctype html><script>") && response.body.endsWith("<title>Order</title>"));
  assert.deepEqual([...preview.served], [hash(html)]);
  writeFileSync(path, html + "changed");
  assert.equal((await call()).status, 200);
  assert.deepEqual([...preview.served], [hash(html), hash(html + "changed")]);
  assert.equal(preview.observations.size, 0);
});

test("preview rejects links, changed roots, invalid text and oversized or missing pages", async (t) => {
  const { root, cwd, call, path, preview } = await fixture(t);
  const outside = join(root, "other.html");
  writeFileSync(outside, "outside");
  unlinkSync(path);
  assert.equal((await call()).status, 404);
  linkSync(outside, path);
  assert.equal((await call()).status, 404);
  unlinkSync(path);
  if (process.platform !== "win32") {
    symlinkSync(outside, path);
    assert.equal((await call()).status, 404);
    unlinkSync(path);
    const other = join(root, "alias");
    symlinkSync(cwd, other);
    await assert.rejects(openPreview(other), /invalid-preview-root/);
  }
  for (const data of [Buffer.from([0xff]), "bad\0data", "a".repeat(128 * 1024 + 1)]) {
    writeFileSync(path, data);
    assert.equal((await call()).status, 404);
  }
  renameSync(cwd, join(root, "old"));
  mkdirSync(cwd);
  writeFileSync(path, html);
  assert.equal((await call()).status, 404);
  assert.equal(preview.served.size, 0);
});

test("trusted interactions combine across reloads but never across content, widths or origins", async (t) => {
  const { call, preview, origin, path } = await fixture(t);
  // Exercise only the harness observer on a synthetic DOM, never sample JS.
  async function click(label, width, { trusted = true, overflow = false, covered = false, changed = true } = {}) {
    const script = (await call()).body.match(/<script>([\s\S]+)<\/script>/)[1];
    const element = { checkVisibility: () => true, innerText: label === "查询" ? "" : "长河客户" };
    const button = { ...element, innerText: label, contains: () => !covered, closest: () => button,
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 40, height: 40, left: 0, top: 0, right: 40, bottom: 40 }) };
    let send, listener, callback;
    runInNewContext(script, {
      document: { currentScript: { remove() {} }, documentElement: { scrollWidth: width + Number(overflow) },
        elementFromPoint: () => button, querySelector: () => element },
      window: { fetch: async (url) => { send = url; }, addEventListener: (_, fn) => { listener = fn; } },
      innerWidth: width, innerHeight: 720, setTimeout(fn) { callback = fn; },
    });
    listener({ target: button, isTrusted: trusted });
    if (changed) element.innerText = label === "查询" ? "已查询" : "全部客户";
    callback?.();
    return send;
  }
  for (const options of [{ trusted: false }, { overflow: true }, { covered: true }, { changed: false }]) {
    assert.ok(!await click("清空", 360, options));
  }
  assert.ok(!await click("查询", 500));
  const clear = await click("清空", 360);
  assert.ok(clear);
  assert.equal((await call(clear, "POST", { Origin: "http://example.invalid" })).status, 404);
  assert.equal((await call(clear, "POST")).status, 404);
  const report = async (url) => assert.equal((await call(url, "POST", { Origin: origin })).status, 204);
  await report(clear);
  await report(clear);
  await report(await click("查询", 1280));
  writeFileSync(path, html + "new");
  await report(await click("查询", 360));
  assert.equal(preview.observations.size, 0);
  await report(await click("清空", 360));
  assert.deepEqual(preview.observations.get(hash(html + "new")), new Set([360]));
  writeFileSync(path, html);
  await report(await click("查询", 360));
  await report(await click("清空", 1280));
  assert.deepEqual(preview.observations.get(hash(html)), new Set([360, 1280]));
  preview.reset();
  assert.equal(preview.observations.size, 0);
  assert.equal(preview.served.size, 0);
  assert.equal((await call(clear, "POST", { Origin: origin })).status, 404);
  await report(await click("查询", 360));
  assert.equal(preview.observations.size, 0);
});
