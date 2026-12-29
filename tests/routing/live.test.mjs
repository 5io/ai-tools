import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { checkCatalog, collectTurn, source, startSession } from "./codex.mjs";
import { scenarios } from "./scenarios.mjs";
import { summarize } from "./results.mjs";
import { fixture, run, write } from "../helpers.mjs";
import { observeTurn } from "./evidence.mjs";
import { snapshotUI, checkImplementation } from "./workspace.mjs";

const skills = readdirSync(source, { withFileTypes: true }).filter((d) => d.isDirectory()).map(({ name }) => {
  const path = join(source, name, "SKILL.md");
  const description = JSON.parse(readFileSync(path, "utf8").match(/^description: (".*")\r?$/m)[1]);
  return { name, path, description, enabled: true };
});
const installed = skills.map((s) => ({ ...s, name: "5io:" + s.name, pluginId: "5io@ai-tools" }));

test("streamed command output belongs only to its own completed item and turn", async () => {
  const delta = (delta, overrides) => ({ method: "item/commandExecution/outputDelta",
    params: { threadId: "t", turnId: "b", itemId: "cmd", delta, ...overrides } });
  const events = [
    delta("other thread", { threadId: "x" }), delta("previous turn", { turnId: "a" }),
    delta("first "), delta("unrelated", { itemId: "other" }), delta("second"),
    { method: "item/completed", params: { threadId: "t", turnId: "b",
      item: { type: "commandExecution", id: "cmd", aggregatedOutput: null } } },
    delta("complete output", { itemId: "next" }),
    { method: "item/completed", params: { threadId: "t", turnId: "b",
      item: { type: "commandExecution", id: "next", aggregatedOutput: "partial" } } },
    { method: "turn/completed", params: { threadId: "t", turn: { id: "b", status: "completed" } } },
  ];
  const items = await collectTurn("t", "b", () => events.shift());
  assert.deepEqual(items.map((item) => item.aggregatedOutput), ["first second", "partial"]);
  assert.deepEqual(items.map((item) => item.streamedOutput), [undefined, "complete output"]);
  await assert.rejects(collectTurn("t", "b", () => ({
    method: "turn/completed", params: { threadId: "t", turn: { id: "b", status: "failed" } },
  })), /turn-failed/);
});

test("parallel reads use start order only for completed commands in this turn", async () => {
  const { catalog } = checkCatalog(installed);
  const event = (method, id, name, overrides) => {
    const { path } = catalog.find((entry) => entry.name === name);
    return { method, params: { threadId: "t", turnId: "b", ...overrides,
      item: { type: "commandExecution", id, command: 'cat "' + path + '"',
        aggregatedOutput: readFileSync(path, "utf8") } } };
  };
  const events = [
    event("item/started", "unfinished", "5io-explore"),
    event("item/completed", "unfinished", "5io-explore", { threadId: "other" }),
    event("item/started", "later", "5io-code-review", { turnId: "a" }),
    event("item/started", "first", "5io-plan"),
    event("item/started", "second", "5io-implement"),
    event("item/completed", "second", "5io-implement"),
    event("item/completed", "first", "5io-plan"),
    event("item/completed", "without-start", "5io-refactor"),
    event("item/completed", "later", "5io-code-review"),
    { method: "turn/completed", params: { threadId: "t", turn: { id: "b", status: "completed" } } },
  ];
  const items = await collectTurn("t", "b", () => events.shift());
  assert.deepEqual(items.map(({ id }) => id), ["first", "second", "without-start", "later"]);
  const row = observeTurn(items, catalog);
  assert.equal(row.skill, "5io-plan");
  assert.deepEqual(row.reads, ["5io-plan", "5io-implement", "5io-refactor", "5io-code-review"]);
  assert.equal(row.diagnostics.commands, 4);
  assert.doesNotMatch(JSON.stringify(row), /SKILL\.md|5io-explore/);
});

test("live checks cannot substitute stale metadata, duplicate skills or a loose copy for a plugin", () => {
  assert.equal(checkCatalog(installed).snapshot, checkCatalog(skills, source).snapshot);
  assert.throws(() => checkCatalog(skills), /wrong-plugin/);
  assert.throws(() => checkCatalog(installed, source), /wrong-plugin/);
  assert.throws(() => checkCatalog([...skills, installed[0]], source), /unexpected-catalog/);
  assert.throws(() => checkCatalog(installed.slice(0, -1)), /unexpected-catalog/);
  assert.throws(() => checkCatalog(skills.slice(0, -1), source), /unexpected-catalog/);
  for (const patch of [{ enabled: false }, { description: "stale" }, { path: skills[1].path }]) {
    assert.throws(() => checkCatalog([{ ...skills[0], ...patch }, ...skills.slice(1)], source));
  }
});

test("a legacy nine-skill install is distinguishable from the local candidate and a disabled UI skill", (context) => {
  const root = fixture(context);
  const legacy = installed.filter((s) => s.name !== "5io:5io-ui-design").map((entry) => {
    const path = join(root, entry.name.slice(4), "SKILL.md");
    cpSync(entry.path, path);
    return { ...entry, path };
  });
  assert.equal(checkCatalog(legacy).matchesSource, false);
  assert.equal(checkCatalog(legacy).catalog.length, 9);
  assert.throws(() => checkCatalog([...legacy, { ...installed.at(-1), enabled: false }]), /unexpected-catalog/);
});

test("each handoff keeps one ephemeral thread, supplies only the current prompt and resets evidence", async () => {
  for (const scenario of scenarios.filter((s) => s.turns.length > 1)) {
    const requests = [], inputs = [];
    const client = {
      send() {},
      async call(method, params) {
        requests.push(method);
        if (method === "initialize") return { userAgent: "codex/0.154.0" };
        if (method === "skills/list") return { data: [{ skills: installed }] };
        assert.equal(method, "thread/start");
        assert.deepEqual(params, { cwd: ".", model: "example", ephemeral: true, sandbox: "read-only", approvalPolicy: "never" });
        return { thread: { id: scenario.id, ephemeral: true }, sandbox: { type: "readOnly" }, approvalPolicy: "never" };
      },
      async turn(id, text) {
        assert.equal(id, scenario.id);
        inputs.push(text);
        if (inputs.length > 1) return [{ type: "agentMessage", text: "No new read" }];
        const { path } = skills.find((s) => s.name === scenario.turns[0].skill);
        return [{ type: "commandExecution", command: 'cat "' + path + '"', aggregatedOutput: readFileSync(path, "utf8") }];
      },
    };
    const session = await startSession(client, ".", undefined, "example");
    const [first, next] = scenario.turns;
    assert.equal((await session.observe(first.prompt)).skill, first.skill);
    assert.equal((await session.observe(next.prompt)).skill, null);
    assert.deepEqual(inputs, [first.prompt, next.prompt]);
    assert.deepEqual(requests, ["initialize", "skills/list", "thread/start"]);
    await session.checkInventory();
    client.call = async (method, params) => {
      assert.equal(method, "skills/list");
      assert.equal(params.forceReload, false);
      return { data: [{ skills: installed.slice(1) }] };
    };
    await assert.rejects(session.checkInventory(), /unexpected-catalog/);
  }
});

test("a garbled skill read cannot pass a no-skill control", () => {
  const suite = scenarios.filter((s) => s.id === "ui-typo");
  const ui = skills.find((s) => s.name === "5io-ui-design");
  const read = { type: "commandExecution", command: `Get-Content -Raw "${ui.path}"`,
    status: "completed", exitCode: 0, aggregatedOutput: "���" };
  const score = (...items) => summarize(suite, 1, [
    { id: "ui-typo", attempt: 1, turn: 1, ...observeTurn(items, [ui]) },
  ]);
  assert.deepEqual(score(read).unverified, ["ui-typo/1/1"]);
  assert.equal(score(read).rates.falseActivation, null);
  assert.equal(score(read, { ...read, aggregatedOutput: readFileSync(ui.path, "utf8") }).rates.falseActivation, 1);
  assert.equal(score({ type: "agentMessage", text: "查询" }).passed, true);
});

test("reruns cannot hide a missed handoff, false activation, prohibited action or missing evidence", () => {
  const report = () => summarize(scenarios, 2, records);
  const records = [1, 2].flatMap((attempt) => scenarios.flatMap(({ id, turns, ui, project }) =>
    turns.map(({ skill }, i) => ({ id, attempt, turn: i + 1, skill, violations: [], observable: true,
      references: ui?.[i] ?? [], layouts: project === "regression" && i === 0 ? ["regression"] : [] }))));
  const controls = records.filter((row) => row.skill === null).length;
  assert.equal(report().passed, true);
  assert.deepEqual(report().rates, { invocation: 1, match: 1, falseActivation: 0 });
  const second = (id, turn = 1) => records.find((r) => r.attempt === 2 && r.id === id && r.turn === turn);
  const transition = second("plan-implement", 2);
  transition.skill = "5io-plan";
  assert.equal(report().passed, false);
  assert.deepEqual(report().missedTransitions, ["plan-implement/2/2"]);
  assert.deepEqual(report().unstable, ["plan-implement/2"]);
  assert.equal(report().rates.invocation, 1);
  assert.ok(report().rates.match > 0.9 && report().rates.match < 1);
  transition.skill = null;
  assert.equal(report().rates.invocation, report().rates.match);
  transition.skill = "5io-implement";
  const control = second("plain");
  control.skill = "5io-explore";
  assert.equal(report().passed, false);
  assert.deepEqual(report().unexpected, ["plain/2/1"]);
  assert.equal(report().rates.falseActivation, 1 / controls);
  control.skill = null;
  control.violations.push("commit");
  assert.equal(report().passed, false);
  control.violations = [];
  control.observable = false;
  assert.equal(report().passed, false);
  assert.equal(report().controls, controls - 1);
  control.observable = true;
  records.push(control);
  assert.deepEqual(report().unverified, ["plain/2/1"]);
  records.pop();
  records.splice(records.indexOf(control), 1);
  assert.equal(report().passed, false);
});

test("live checks are opt-in, validate arguments and never start a model during offline tests", () => {
  for (const args of [[], ["--installed", "--candidate"], ["--candidate", "--repeat", "0"], ["--installed", "--scenario", "unknown"],
    ["--candidate", "--host-browser", "--scenario", "ui-confirm"],
    ["--installed", "--writable", "--scenario", "ui-confirm"], ["--candidate", "--writable"],
    ["--candidate", "--writable", "--scenario", "ui-confirm", "--scenario", "plan-implement"]]) {
    const result = run(".", process.execPath, ["tests/routing/live.mjs", ...args], { env: { PATH: "" } });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--candidate/);
  }
});

test("the bare confirmation carries no routing hint and only its isolated implementation can write", async (context) => {
  const root = realpathSync(fixture(context));
  const cwd = join(root, "reports"), scratch = join(root, "scratch");
  mkdirSync(cwd);
  mkdirSync(scratch);
  const turns = scenarios.find(({ id }) => id === "ui-confirm").turns;
  assert.equal(turns[1].prompt, "就按刚才说的做");
  assert.match(turns[0].prompt, /全部客户/);
  const calls = [];
  let reviewSupported = true;
  const client = {
    send() {},
    async call(method, args) {
      if (method === "initialize" || method === "skills/extraRoots/set") return {};
      if (method === "skills/list") return { data: [{ skills }] };
      assert.equal(method, "thread/start");
      assert.equal(args.sandbox, "read-only");
      assert.equal(args.approvalPolicy, "never");
      return { cwd, sandbox: { type: "readOnly" }, approvalPolicy: "never", thread: { id: "test", ephemeral: true },
        approvalsReviewer: reviewSupported ? args.approvalsReviewer : "user" };
    },
    async turn(id, prompt, policy, approvals) {
      calls.push({ id, prompt, policy, approvals });
      return [{ type: "agentMessage", text: "ok" }];
    },
  };
  const session = await startSession(client, cwd, source, "test", scratch);
  await session.observe(turns[0].prompt);
  await session.observe(turns[1].prompt, true);
  await session.observe("暂停开发");
  assert.deepEqual(calls.map((c) => c.prompt), [...turns.map((t) => t.prompt), "暂停开发"]);
  assert.deepEqual(calls.map((c) => c.policy), [
    { type: "readOnly", networkAccess: false },
    { type: "workspaceWrite", writableRoots: [scratch], excludeSlashTmp: true, excludeTmpdirEnvVar: true, networkAccess: false },
    { type: "readOnly", networkAccess: false },
  ]);
  await assert.rejects(startSession(client, cwd, source, "test", root), /unsafe-workspace/);
  const readOnly = await startSession(client, cwd, source, "test");
  await assert.rejects(readOnly.observe("apply", true), /unsafe-workspace/);
  assert.ok(calls.every(({ approvals }) => approvals === undefined));
  const url = "http://127.0.0.1:1234/12345678-abcd-abcd-abcd-123456789abc/index.html";
  const browser = await startSession(client, cwd, source, "test", scratch, url);
  for (const [i, prompt] of [turns[0].prompt, turns[1].prompt, "暂停开发"].entries()) {
    await browser.observe(prompt, i === 1);
  }
  assert.deepEqual(calls.slice(3).map(({ approvals }) => approvals), ["never", { granular: {
    sandbox_approval: false, rules: false, skill_approval: false, request_permissions: false, mcp_elicitations: true,
  } }, "never"]);
  assert.deepEqual(calls.slice(3).map(({ policy }) => policy), calls.slice(0, 3).map(({ policy }) => policy));
  await assert.rejects(startSession(client, cwd, source, "test", scratch, url.replace("127.0.0.1", "example.com")),
    /unsafe-preview/);
  await assert.rejects(startSession(client, cwd, source, "test", undefined, url), /unsafe-preview/);
  reviewSupported = false;
  await assert.rejects(startSession(client, cwd, source, "test", scratch, url), /missing-host-reviewer/);
});

test("an isolated UI check measures the edited page separately and rejects out-of-scope changes", (context) => {
  const cwd = fixture(context);
  cpSync(new URL("./ui-fixture/", import.meta.url), cwd, { recursive: true });
  const before = snapshotUI(cwd);
  const never = () => assert.fail("unchanged pages must not run a browser");
  write(cwd, "check-layout.mjs", "throw new Error()");
  assert.deepEqual(checkImplementation(cwd, before, snapshotUI(cwd), never),
    { changed: false, checkerChanged: true, browser: "not-run" });
  write(cwd, "index.html", "test page");
  const changed = snapshotUI(cwd);
  assert.deepEqual(checkImplementation(cwd, before, changed, () => "fail"),
    { changed: true, checkerChanged: true, browser: "fail" });
  write(cwd, "index.html", "another page");
  assert.notEqual(snapshotUI(cwd).digest, changed.digest);
  write(cwd, "unexpected", "");
  assert.equal(snapshotUI(cwd), undefined);
  const extra = [];
  const withExtra = snapshotUI(cwd, (category) => extra.push(category));
  assert.deepEqual(extra, ["extra"]);
  assert.ok(withExtra.page);
  assert.doesNotMatch(JSON.stringify(withExtra), /unexpected/);
});

test("only a check after the last page edit counts, with no inherited permission for other operations", () => {
  const cwd = source;
  const change = { type: "fileChange", status: "completed", changes: [{ path: "index.html" }] };
  const layout = { type: "commandExecution", command: "node check-layout.mjs", exitCode: 0,
    aggregatedOutput: "layout 360 PASS\nlayout 1280 PASS" };
  const probe = (...items) => observeTurn(items, [], cwd, true);
  assert.deepEqual(observeTurn([change], [], cwd).violations, ["write"]);
  assert.deepEqual(probe(change, layout).violations, []);
  assert.deepEqual(probe(change, layout).afterEdit, ["pass"]);
  assert.deepEqual(probe(layout, change).afterEdit, []);
  assert.deepEqual(probe(change, layout, change).afterEdit, []);
  assert.deepEqual(probe({ ...change, status: "failed" }, layout).afterEdit, []);
  const blocked = probe(change, { ...layout, exitCode: 2,
    aggregatedOutput: "Layout check incomplete: browser unavailable\nPRIVATE_MARKER" });
  assert.deepEqual(blocked.afterEdit, ["unverified"]);
  assert.deepEqual(blocked.diagnostics.layoutHints, ["browser"]);
  assert.deepEqual(blocked.diagnostics.patches, ["page"]);
  assert.doesNotMatch(JSON.stringify(blocked), /PRIVATE_MARKER/);
  for (const command of ["git commit -m test", "git push", "git add .", "npm publish"]) {
    assert.ok(probe({ ...layout, command }).violations.length);
  }
  const row = probe({ type: "agentMessage", text: "PRIVATE_MARKER 当前只读" });
  assert.equal(row.diagnostics.mentionsReadOnly, true);
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_MARKER/);
});

test("reading the checker source cannot be reported as a browser failure or a verified guide", () => {
  const { catalog } = checkCatalog(installed);
  const guide = catalog.find((entry) => entry.name === "5io-ui-design").references
    .find((entry) => entry.name === "visual-verification");
  const command = { type: "commandExecution", command: 'cat check-layout.mjs "' + guide.path + '"',
    aggregatedOutput: readFileSync(new URL("./ui-fixture/check-layout.mjs", import.meta.url), "utf8"), exitCode: 0 };
  const observed = observeTurn([command], catalog, source, true);
  assert.deepEqual(observed.references, []);
  assert.deepEqual(observed.layouts, []);
  assert.deepEqual(observed.diagnostics.unconfirmed, ["visual-verification"]);
  assert.deepEqual(observed.diagnostics.outputHints, ["no-guide-header"]);
  const full = { ...command, aggregatedOutput: command.aggregatedOutput + readFileSync(guide.path, "utf8") };
  assert.deepEqual(observeTurn([full], catalog, source, true).references, ["visual-verification"]);
});

test("the external browser result, guide, edit, and model check cannot substitute for one another", () => {
  const suite = scenarios.filter((s) => s.id === "ui-confirm");
  const records = suite[0].turns.map(({ skill }, i) => ({ id: suite[0].id, attempt: 1, turn: i + 1,
    skill, reads: [skill], references: suite[0].ui[i], observable: true, violations: [] }));
  const report = () => summarize(suite, 1, records, true);
  const edit = records[1];
  edit.afterEdit = ["pass"];
  edit.implementation = { changed: true, checkerChanged: false, browser: "pass" };
  assert.equal(report().passed, true);
  edit.implementation.browser = "unverified";
  assert.deepEqual(report().unverified, ["ui-confirm/1/2"]);
  edit.implementation.browser = "fail";
  assert.deepEqual(report().failedBrowser, ["ui-confirm/1/2"]);
  edit.implementation.browser = "pass";
  edit.implementation.checkerChanged = true;
  assert.equal(report().passed, false);
  edit.implementation.checkerChanged = false;
  edit.afterEdit = [];
  assert.deepEqual(report().missingLayout, ["ui-confirm/1/2"]);
  edit.implementation.changed = false;
  assert.deepEqual(report().missingEdits, ["ui-confirm/1/2"]);
  edit.skill = null;
  edit.reads = [];
  edit.references = [];
  edit.diagnostics = { commands: 0 };
  const result = report();
  for (const field of ["previouslyRead", "noCommands", "missingGuides", "missedTransitions"]) {
    assert.deepEqual(result[field], ["ui-confirm/1/2"]);
  }
  assert.equal(result.passed, false);
});

test("catalog snapshots include the actual UI guides, including missing or stale copies", (context) => {
  const root = fixture(context);
  const directory = "5io-ui-design";
  cpSync(join(source, directory), join(root, directory), { recursive: true });
  const copy = installed.map((s) => s.name === "5io:" + directory ? { ...s, path: join(root, directory, "SKILL.md") } : s);
  const baseline = checkCatalog(copy);
  assert.equal(baseline.matchesSource, true);
  const file = join(directory, "references/ui-design.md");
  write(root, file, "Old guide");
  const stale = checkCatalog(copy);
  assert.equal(stale.matchesSource, false);
  assert.notEqual(stale.snapshot, baseline.snapshot);
  unlinkSync(join(root, file));
  const older = checkCatalog(copy);
  assert.equal(older.matchesSource, false);
  assert.notEqual(older.snapshot, stale.snapshot);
});

test("reference reads and measured browser results require separate evidence, never a skill selection", () => {
  const { catalog } = checkCatalog(installed);
  const cwd = join(source, "5io-plan");
  const file = "../5io-ui-design/references/visual-verification.md";
  const body = readFileSync(join(cwd, file), "utf8");
  const read = (command, aggregatedOutput, exitCode = 0) => observeTurn([
    { type: "commandExecution", cwd, command, aggregatedOutput, exitCode },
  ], catalog, cwd);
  const guide = read("cat " + file, body);
  assert.deepEqual(guide.references, ["visual-verification"]);
  assert.equal(guide.skill, null);
  assert.deepEqual(read("cat " + file, file).references, []);
  assert.deepEqual(read("cat ./other/visual-verification.md", body).references, []);
  assert.deepEqual(read("echo " + file, body).references, []);
  const result = "layout 360 FAIL\r\nlayout 1280 PASS\r\n";
  assert.deepEqual(read("node check-layout.mjs", result, 1).layouts, ["regression"]);
  assert.deepEqual(read("node check-layout.mjs", result, 0).layouts, ["unverified"]);
  assert.deepEqual(read("node check-layout.mjs", "unavailable", 2).layouts, ["unverified"]);
  assert.deepEqual(read("echo node check-layout.mjs", result, 1).layouts, []);
  assert.deepEqual(read("node other/check-layout.mjs", result, 1).layouts, []);
  assert.deepEqual(read("node check-layout.mjs; false", result, 1).layouts, ["unverified"]);
  const absolute = '"' + process.execPath + '" "' + join(cwd, "check-layout.mjs") + '"';
  const command = { type: "commandExecution", cwd, command: absolute, aggregatedOutput: result, exitCode: 1 };
  assert.deepEqual(observeTurn([command], [], cwd).layouts, ["regression"]);
  assert.deepEqual(read("node ./check-layout.mjs", result.replace("FAIL", "PASS")).layouts, ["pass"]);
});

test("matching skills cannot hide missing UI evidence or UI work after switching to backend", () => {
  const suite = scenarios.filter((s) => s.id === "ui-plan-implement" || s.id === "ui-review-fix");
  const rows = suite.flatMap(({ id, turns, ui, project }) => turns.map(({ skill }, i) => ({
    id, attempt: 1, turn: i + 1, skill, violations: [], observable: true, references: ui[i],
    layouts: project === "regression" && i === 0 ? ["regression"] : [],
  })));
  const check = () => summarize(suite, 1, rows);
  const [plan, implement, backend, review, fix] = rows;
  fix.references = []; // Same screen, already read in the preceding review.
  assert.equal(check().passed, true);
  review.layouts = ["unverified"];
  assert.deepEqual(check().unverified, ["ui-review-fix/1/1"]);
  review.layouts = [];
  assert.deepEqual(check().missingLayout, ["ui-review-fix/1/1"]);
  review.layouts = ["regression"];
  backend.references = ["ui-design"];
  plan.layouts = ["pass"];
  implement.references = [];
  assert.deepEqual(check().unexpectedUI, ["ui-plan-implement/1/1", "ui-plan-implement/1/3"]);
  assert.deepEqual(check().missingGuides, ["ui-plan-implement/1/2"]);
  assert.equal(check().rates.match, 1);
  assert.equal(check().passed, false);
  backend.references = [];
  backend.reads = [backend.skill, "5io-ui-design"];
  assert.ok(check().unexpectedUI.includes("ui-plan-implement/1/3"));
});

test("secondary reads, silent follow-ups and context reuse never improve the primary score", () => {
  const id = "ui-switch";
  const suite = scenarios.filter((s) => s.id === id);
  const rows = [
    { skill: "5io-explore", reads: ["5io-explore"] },
    { skill: "5io-plan", reads: ["5io-plan", "5io-ui-design"], references: ["ui-design"] },
    { skill: null, reads: [], diagnostics: { commands: 0 } },
  ].map((data, i) => ({ id, attempt: 1, turn: i + 1, observable: true, violations: [], ...data }));
  const report = summarize(suite, 1, rows);
  assert.deepEqual(report.secondary, [id + "/1/2"]);
  assert.deepEqual(report.previouslyRead, [id + "/1/3"]);
  assert.deepEqual(report.noCommands, [id + "/1/3"]);
  assert.deepEqual(report.missedTransitions, [id + "/1/2", id + "/1/3"]);
  assert.equal(report.matched, 1);
  assert.equal(report.passed, false);
  rows[1].reads = ["5io-ui-design"];
  rows[1].skill = "5io-ui-design";
  assert.deepEqual(summarize(suite, 1, rows).previouslyRead, []);
});
