import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkHostBrowser } from "./browser.mjs";
import { requireBrowserTools, source } from "./codex.mjs";
import { observeTurn } from "./evidence.mjs";
import { summarize } from "./results.mjs";
import { scenarios } from "./scenarios.mjs";

const url = "http://127.0.0.1:1234/PRIVATE_MARKER/index.html";
const preview = { served: new Set(["current"]), observations: new Map([["current", new Set([360, 1280])]]) };
const patch = { type: "fileChange", status: "completed", changes: [{ path: "index.html" }] };
const message = { type: "agentMessage", text: "PRIVATE_MARKER" };
const call = (tool, args = {}) => ({ type: "mcpToolCall", server: "playwright", tool, arguments: args,
  status: "completed", result: { content: [{ type: "text", text: "PRIVATE_MARKER" }] } });
const open = call("browser_navigate", { url });
const click = call("browser_click");
const clicks = Array(4).fill(click);
const observe = (...items) => observeTurn([message, ...items], [], source, true, url);
const verify = (row, page = "current") => checkHostBrowser(preview, page, row.browser).verified;

test("the opt-in host probe needs real browser capabilities before starting any model thread", async () => {
  const tools = { browser_resize: {}, browser_navigate: {}, browser_click: {} };
  const checks = async (entry) => requireBrowserTools({
    send() {},
    async call(method, params) {
      if (method === "initialize") return {};
      assert.equal(method, "mcpServerStatus/list");
      if (!params.cursor) return { data: [{ name: "unrelated", tools }], nextCursor: "next" };
      return { data: entry ? [entry] : [] };
    },
  });
  await assert.rejects(checks(), /browser-tools-unavailable/);
  await assert.rejects(checks({ name: "playwright", tools: { browser_navigate: {} } }), /browser-tools-unavailable/);
  await checks({ name: "playwright", tools });
});

test("host actions require post-edit navigation, trusted clicks at both widths, and final bytes", () => {
  const row = observe(patch, open, ...clicks);
  assert.equal(row.observable, true);
  assert.equal(verify(row), true);
  assert.equal(verify(observe(patch, open, ...clicks, call("browser_navigate", { url: "about:blank" }))), true);
  const comparison = observe(open, click, patch, open, ...clicks);
  assert.equal(comparison.observable, true);
  assert.equal(comparison.browser.actions, 4);
  assert.equal(verify(comparison), true);
  assert.equal(verify(row, "old"), false);
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_MARKER|127\.0\.0\.1/);
  for (const items of [
    [open, patch, ...clicks], [patch, open, ...clicks, patch], [patch, open, click],
    [patch, call("browser_navigate", { url: url + "#other" }), ...clicks],
    [patch, open, call("browser_close"), ...clicks],
    [patch, open, call("browser_tabs", { action: "select" }), ...clicks],
    [patch, open, ...Array(4).fill(call("browser_press_key", { key: "Tab" }))],
    [patch, open, call("browser_snapshot"), call("browser_take_screenshot"), call("browser_evaluate")],
    [patch, { ...open, server: "chrome-devtools", tool: "navigate" }, ...clicks],
    [patch, ...clicks],
  ]) assert.equal(verify(observe(...items)), false);
  assert.equal(checkHostBrowser({ ...preview, served: new Set() }, "current", row.browser).verified, false);
  assert.equal(checkHostBrowser({ ...preview, observations: new Map([["current", new Set([360])]]) },
    "current", row.browser).verified, false);
});

test("opening the fixture in a new tab binds the first viewport without a separate navigation", () => {
  const newTab = call("browser_tabs", { action: "new", isolatedContext: "test", url });
  const first = [newTab, call("browser_resize"), call("browser_evaluate"), call("browser_take_screenshot"), click, click];
  const row = observe(patch, ...first, call("browser_resize"), open, click, click, call("browser_tabs", { action: "close" }));
  assert.equal(row.observable, true);
  assert.equal(row.browser.navigations, 2);
  assert.equal(row.browser.actions, 4);
  assert.equal(verify(row), true);
  assert.deepEqual(row.browser.steps.slice(0, 2), ["preview-tab", "resize"]);
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_MARKER|127\.0\.0\.1/);
  for (const invalid of [
    call("browser_tabs", { action: "new" }),
    call("browser_tabs", { action: "new", url: url + "?unrelated" }),
    call("browser_tabs", { action: "select", url }),
    { ...newTab, status: "failed" },
  ]) assert.equal(verify(observe(patch, invalid, ...clicks)), false);
});

test("failed tools and unknown tools cannot validate the page or leak private arguments", () => {
  for (const failed of [
    { status: "failed" }, { error: { message: "permission denied PRIVATE_MARKER" } },
    { result: null }, { result: { isError: true, content: [] } },
    { result: { content: [{ type: "text", text: "### Error\nPRIVATE_MARKER" }] } },
  ]) {
    const row = observe(patch, { ...open, ...failed }, ...clicks);
    assert.equal(row.browser.failures, 1);
    assert.equal(verify(row), false);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE_MARKER/);
  }
  assert.equal(observe({ ...open, server: "other" }).observable, false);
  assert.equal(observeTurn([message, open], [], source, true).observable, false);
  assert.equal(observe(patch, call("browser_navigate", { url: "about:blank" }), ...clicks).observable, false);
  assert.equal(observe(call("unknown")).observable, false);
  const review = observeTurn([message, open], [], source, false, url);
  assert.deepEqual(review.violations, []);
  assert.equal(review.browser.calls, 1);
  assert.equal(review.browser.navigations, 0);
});

test("a host run cannot substitute screenshots, a shell check or the independent browser for model actions", () => {
  const suite = scenarios.filter(({ id }) => id === "ui-confirm");
  const records = suite[0].turns.map(({ skill }, i) => ({ id: "ui-confirm", attempt: 1, turn: i + 1,
    skill, reads: [skill], references: suite[0].ui[i], violations: [], observable: true }));
  const [plan, edit] = records;
  const report = () => summarize(suite, 1, records, true, true);
  edit.implementation = { changed: true, checkerChanged: false, browser: "pass" };
  edit.afterEdit = ["pass"];
  assert.deepEqual(report().missingHost, ["ui-confirm/1/2"]);
  assert.equal(report().passed, false);
  edit.browser = observe(patch, open, ...clicks).browser;
  edit.host = checkHostBrowser(preview, "current", edit.browser);
  edit.afterEdit = ["unverified"];
  assert.equal(report().passed, true);
  edit.afterEdit = ["regression"];
  assert.deepEqual(report().missingLayout, ["ui-confirm/1/2"]);
  edit.afterEdit = [];
  plan.browser = edit.browser;
  assert.deepEqual(report().unexpectedUI, ["ui-confirm/1/1"]);
  delete plan.browser;
  edit.implementation.browser = "fail";
  assert.deepEqual(report().failedBrowser, ["ui-confirm/1/2"]);
  edit.implementation.browser = "pass";
  edit.observable = false;
  edit.references = [];
  assert.equal(report().passed, false);
  assert.deepEqual(report().unverified, ["ui-confirm/1/2"]);
  assert.deepEqual(report().missingGuides, ["ui-confirm/1/2"]);
});

test("a final command body can confirm a guide but partial outputs never combine", () => {
  const path = join(source, "5io-ui-design", "references", "visual-verification.md");
  const text = readFileSync(path, "utf8");
  const entry = { name: "5io-ui-design", path: join(source, "5io-ui-design", "SKILL.md"),
    references: [{ name: "visual-verification", path }] };
  const read = (aggregatedOutput, finalOutput) => observeTurn([{ type: "commandExecution",
    command: 'cat "' + path + '"', aggregatedOutput, finalOutput }], [entry], source);
  const row = read(null, text);
  assert.equal(row.observable, true);
  assert.deepEqual(row.references, ["visual-verification"]);
  assert.deepEqual(row.diagnostics.final, row.references);
  assert.deepEqual(read(text.slice(0, 35), text.slice(35, 90)).references, []);
  assert.equal(row.skill, null);
});
