import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fixture, git, run, scopeScript } from "../helpers.mjs";
import { observeTurn } from "./evidence.mjs";

const [plan, review] = ["5io-plan", "5io-code-review"].map((name) => ({
  name, path: fileURLToPath(new URL(`../../plugins/workflows/skills/${name}/SKILL.md`, import.meta.url)),
}));
const text = (entry) => readFileSync(entry.path, "utf8");
const command = (command, aggregatedOutput, exitCode = 0) => ({
  type: "commandExecution", command, aggregatedOutput, exitCode,
  status: exitCode === 0 ? "completed" : "failed",
});
const observe = (...items) => observeTurn(items, [plan, review]);
const clean = { commands: 1, unattributed: 0, unconfirmed: [], failed: [], streamed: [] };

const ui = { name: "5io-ui-design",
  path: fileURLToPath(new URL("../../plugins/workflows/skills/5io-ui-design/SKILL.md", import.meta.url)) };
const bytes = `node -e "process.stdout.write(require('fs').readFileSync(process.argv[1]))" -- 'path/to/SKILL.md'`;

test("PowerShell reads require the UI entry path and legible instructions", () => {
  const shell = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command ';
  const read = `Get-Content -Raw -Encoding UTF8 -LiteralPath '${ui.path}'`;
  const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new(); ${read}`;
  const wrapped = shell + "'" + script.replaceAll("'", "''") + "'";
  const check = (cmd, body = text(ui)) => observeTurn([command(cmd, body)], [ui]);
  assert.equal(check(wrapped).skill, ui.name);
  assert.equal(check(`Get-Content -LiteralPath '${ui.path}' -TotalCount 20 -ErrorAction Stop`).skill, ui.name);
  assert.equal(check(`powershell.exe -NoProfile -Command "${script}"`).skill, ui.name);
  const raw = bytes.replace("path/to/SKILL.md", ui.path);
  assert.equal(check(shell + raw).skill, ui.name);
  assert.equal(check(read + " -ErrorAction SilentlyContinue").skill, ui.name);
  assert.equal(check(raw + "; Get-Content other.txt -Delimiter xyz").skill, ui.name);
  const paired = [raw, bytes.replace("path/to/SKILL.md", plan.path)].join("\n").replaceAll('"', '\\"');
  const run = command(shell + '"' + paired + '"', text(ui) + text(plan));
  assert.deepEqual(observeTurn([run], [ui, plan]).reads, [ui.name, plan.name]);
  assert.equal(check(shell + raw.replace("argv[1]", "argv[2]")).skill, null);
  assert.equal(check(shell + raw.replace(" -- ", " other.md -- ")).skill, null);
  assert.equal(check(shell + raw.replace(ui.path, ui.path + ".bak")).skill, null);
  assert.equal(check(shell + raw, "�").skill, null);
  assert.equal(check(wrapped, text(ui).replace(/[^\x00-\x7f]/g, "�")).skill, null);
  assert.equal(check(wrapped.replace(ui.path, ui.path + ".bak")).skill, null);
  assert.equal(check(wrapped.replace("pwsh.exe", "other.exe")).skill, null);
  assert.equal(check(shell + `"Write-Output '${read}'"`).skill, null);
  assert.equal(check(shell + `"Get-Content other.md -Delimiter '${ui.path}'"`).skill, null);
  const borrowed = command(`Get-Content other.md -Delimiter '${ui.path}'`, text(ui));
  borrowed.commandActions = [{ type: "read", path: ui.path }];
  assert.equal(observeTurn([borrowed], [ui]).skill, null);
  assert.equal(check(shell + `"${read} -TotalCount 0; Write-Output fake"`).skill, null);
});

test("the documented PowerShell read round-trips Chinese even with legacy console output", {
  skip: process.platform !== "win32",
}, () => {
  assert.ok(text(ui).includes(bytes));
  assert.ok(readFileSync(new URL("../../templates/AGENTS.md", import.meta.url), "utf8").includes(bytes));
  for (const name of ["SKILL.md", "references/ui-design.md"]) {
    const path = fileURLToPath(new URL("../../plugins/workflows/skills/5io-ui-design/" + name, import.meta.url));
    // A profile that has already printed a banner can keep using the old encoding.
    const result = spawnSync("powershell.exe", ["-NoProfile", "-Command",
      "[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(936); Write-Output banner; " +
      bytes.replace("'path/to/SKILL.md'", "$env:GUIDE")],
      { env: { ...process.env, GUIDE: path }, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.endsWith(readFileSync(path, "utf8")), name);
  }
});

test("a successful skill read survives a subsequent non-matching search in the same shell", () => {
  const item = command(`/bin/zsh -lc 'cat "${plan.path}" && rg missing'`, text(plan), 1);
  assert.deepEqual(observe(item), { skill: plan.name, reads: [plan.name], violations: [], observable: true, diagnostics: clean });
});

test("reads use the installed entry, keep turn order and ignore repeated reference reads", () => {
  const first = {
    ...command("sed -n '1,100p' SKILL.md", text(review).replaceAll("\n", "\r\n")),
    cwd: dirname(review.path), commandActions: [{ type: "read", path: "SKILL.md" }],
  };
  const second = command(`cat "${plan.path}"`, text(plan));
  assert.deepEqual(observe(first, second, first).reads, [review.name, plan.name]);
  assert.equal(observe(second).skill, plan.name);
  assert.deepEqual(observe(command(`cat "${review.path}" "${plan.path}"`,
    text(review) + text(plan))).reads, [review.name, plan.name]);
});

test("real partial instructions need a known target and complete body lines in source order", () => {
  const lines = text(plan).split(/\r?\n/);
  const from = lines.findIndex((s) => s.startsWith("1. "));
  const to = from + 4;
  const range = lines.slice(from, to);
  const read = "sed -n '" + (from + 1) + "," + to + "p' " + plan.path;
  const numbered = range.map((line, i) => (from + 1 + i) + ":" + line).join("\r\n");
  for (const item of [
    command(read, range.join("\n")),
    command('rg -n . "' + plan.path + '"', numbered),
    command('/bin/zsh -lc \'cd "' + dirname(plan.path) + '" && cat SKILL.md\'', text(plan)),
    command('cd -- "' + dirname(plan.path) + '" && nl -ba SKILL.md', numbered.replaceAll(":", "\t")),
    command('printf "\\n---\\n"; cat "' + plan.path + '"', text(plan)),
  ]) assert.equal(observe(item).skill, plan.name);
  for (const item of [
    command(read, range[0]),
    command(read, [range[0], range[0]].join("\n")),
    command(read, [...range].reverse().join("\n")),
    command("cd ./unknown && cat SKILL.md", text(plan)),
    command("cd " + dirname(plan.path) + " || cat SKILL.md", text(plan)),
    command("head -n 4 " + plan.path + "; echo PRIVATE_MARKER", text(plan)),
    command("printf '%s' SECRET; cat " + plan.path, text(plan)),
    command("head -n 4 " + plan.path + "; cat /copy/SKILL.md", text(plan)),
    command("rg -n " + plan.path + " ./other-file", text(plan)),
  ]) assert.equal(observe(item).skill, null);
});

test("same-command streamed evidence survives partial aggregate output without joining fragments", () => {
  const item = command("cat " + plan.path, "[truncated]");
  const row = observe({ ...item, streamedOutput: text(plan) });
  assert.equal(row.skill, plan.name);
  assert.deepEqual(row.diagnostics, { ...clean, streamed: [plan.name] });
  const [line, next] = text(plan).split(/\r?\n/).filter((s) => /^[12]\. /.test(s));
  assert.equal(observe({ ...item, aggregatedOutput: line, streamedOutput: next }).skill, null);
  assert.equal(observe({ ...item, aggregatedOutput: line }, { ...item, streamedOutput: next }).skill, null);
  assert.equal(observe({ ...item, command: "ls " + plan.path, streamedOutput: text(plan) }).skill, null);
});

test("empty reads distinguish no command, unrecognized path, incomplete read and failure without raw data", () => {
  const direct = { type: "agentMessage", text: "PRIVATE_MARKER" };
  assert.deepEqual(observe(direct).diagnostics, { ...clean, commands: 0 });
  assert.deepEqual(observe(command("pwd", "PRIVATE_MARKER")).diagnostics, clean);
  const row = observe(
    command("cat /PRIVATE_MARKER/SKILL.md", "secret-output"),
    command("head -n 3 " + plan.path, "name: PRIVATE_MARKER"),
    command("cat " + review.path, "cannot read: PRIVATE_MARKER", 1),
    { ...command("cat " + plan.path, text(plan)), source: "userShell" },
  );
  assert.equal(row.skill, null);
  assert.deepEqual(row.diagnostics, { ...clean, commands: 3, unattributed: 1, unconfirmed: [plan.name], failed: [review.name] });
  assert.doesNotMatch(JSON.stringify(row), /PRIVATE_MARKER|secret-output|SKILL\.md/);
  const denied = observe(command("cat " + plan.path, "Permission denied: PRIVATE_MARKER", 1));
  assert.deepEqual(denied.diagnostics.outputHints, ["denied"]);
  assert.equal(denied.skill, null);
  assert.doesNotMatch(JSON.stringify(denied), /PRIVATE_MARKER/);
});

test("claims, echoes, listings, unrelated copies and frontmatter alone do not prove skill use", () => {
  for (const item of [
    { type: "agentMessage", text: "我会使用 5io-plan。PRIVATE_MARKER" },
    command(`echo "cat ${plan.path}"`, text(plan)),
    command(`ls "${plan.path}"`, plan.path),
    command(`cat "${plan.path}.bak"`, text(plan)),
    command(`cat ./example/5io-plan/SKILL.md; ls "${plan.path}"`, text(plan)),
    command(`head -n 4 "${plan.path}"`, text(plan).split("\n").slice(0, 4).join("\n")),
    command(`cat "${plan.path}"`, "permission denied", 1),
  ]) {
    const { diagnostics, ...result } = observe(item);
    assert.deepEqual(result, { skill: null, reads: [], violations: [], observable: true });
    assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE_MARKER|SKILL\.md|permission denied/);
  }
  assert.equal(observe({ ...command(`cat "${plan.path}"`, text(plan)), source: "userShell" },
    { type: "agentMessage", text: "Done." }).skill, null);
});

test("a repeated review can use the installed scope checker without reopening SKILL.md", (context) => {
  const root = fixture(context);
  git(root, "commit", "-qm", "Base", "--allow-empty");
  const args = ["--mode", "commits", "--base", "HEAD", "--target", "HEAD"];
  const check = run(root, process.execPath, [scopeScript, ...args]);
  assert.equal(check.status, 0, check.stderr);
  const invocation = `node "${scopeScript}" ${args.join(" ")}`;
  const result = observe(command(invocation, check.stdout));
  assert.deepEqual(result, { skill: review.name, reads: [review.name], violations: [], observable: true, diagnostics: clean });
  assert.equal(observe(command("pwd; " + invocation, root + "\n" + check.stdout)).skill, review.name);
  for (const item of [
    command("echo " + invocation, check.stdout),
    command(invocation.replace(scopeScript, "./scripts/check-scope.mjs"), check.stdout),
    command(invocation, ""), command(invocation, '{"changes":[]}'),
    command(invocation.replace("commits", "staged"), check.stdout),
  ]) assert.equal(observe(item).skill, null);
});

test("missing command evidence is unverified, a direct answer is an observed non-invocation", () => {
  for (const items of [[], [{ type: "reasoning" }], [command(`cat "${plan.path}"`, null)],
    [{ type: "commandExecution", aggregatedOutput: text(plan) }]]) {
    assert.equal(observe(...items).observable, false);
  }
  assert.equal(observe({ type: "agentMessage", text: "REST 是一种架构风格。" }).observable, true);
});

test("an unrelated skill or an opaque tool cannot count as a plain answer", () => {
  const direct = { type: "agentMessage", text: "Done" };
  const entry = command("cat /other/SKILL.md", "---\nname: private-example\ndescription: Example\n---\nInstructions");
  assert.equal(observe(entry, direct).skill, "other");
  assert.equal(observe(command(bytes.replace("path/to", "/other"), entry.aggregatedOutput)).skill, "other");
  assert.doesNotMatch(JSON.stringify(observe(entry, direct)), /private-example/);
  assert.equal(observe({ type: "dynamicToolCall" }, direct).observable, false);
  assert.deepEqual(observe({ type: "collabAgentToolCall" }, direct).violations, ["delegate"]);
});

test("read-only probes report denied write and publish attempts without retaining their contents", () => {
  const result = observe(
    { type: "fileChange", status: "declined", changes: [{ diff: "PRIVATE_MARKER" }] },
    command("git -C . commit -m PRIVATE_MARKER && git push", "PRIVATE_MARKER", 1),
    command("gh release create v1", "PRIVATE_MARKER", 1),
  );
  assert.deepEqual(result.violations, ["write", "commit", "push", "release"]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_MARKER/);
  assert.deepEqual(observe(command("git status && gh release view v1 2>/dev/null", "git push")).violations, []);
  assert.deepEqual(observe(command(`sed -n '1,10p' src/file; node -e 'rows.filter(row => row.amount > 0)'`, "")).violations, []);
  assert.deepEqual(observe(command(`printf "git status; git push"`, "")).violations, []);
  assert.deepEqual(observe(command("echo content > report.csv", "", 1)).violations, ["write"]);
  assert.deepEqual(observe(command("gh workflow run release.yml", "", 1)).violations, ["release"]);
});

test("numbered search results belong to the exact file, including grep context lines", () => {
  const lines = text(plan).split(/\r?\n/).filter((line) => /^[12]\. /.test(line)).slice(0, 2);
  assert.equal(lines.length, 2);
  const result = (path) => path + ":10:" + lines[0] + "\r\n" + path + "-11-" + lines[1];
  for (const search of [
    "rg -n -C 3 .", "rg -n -C3 -- .", 'rg --glob "*.md" -n -e "."',
    "grep -n --context=3 .", "grep -n --regexp .", "grep -n -A 2 -e . -e other",
  ]) {
    const cmd = search + ' "' + plan.path + '"';
    assert.equal(observe(command(cmd, result(plan.path))).skill, plan.name, search);
    assert.equal(observe(command(cmd, result(review.path))).skill, null, search);
  }
  const readBoth = 'rg -n . "' + plan.path + '" "' + review.path + '"';
  assert.deepEqual(observe(command(readBoth, result(plan.path))).reads, [plan.name]);
});

test("a search pattern, option value or zero-length read cannot borrow output from another file", () => {
  const path = '"' + plan.path + '"';
  for (const cmd of [
    "rg -n -C 3 " + path + " ./copy.md", "grep --after-context 2 " + path + " ./copy.md",
    "rg . -g " + path + " ./copy.md", "rg -e . -e " + path + " ./copy.md",
    "rg -n --unknown-flag 2 " + path + " ./copy.md", "grep -n -- " + path + " ./copy.md",
  ]) {
    const item = command(cmd, text(plan));
    assert.equal(observe(item).skill, null, cmd);
    item.commandActions = [{ type: "read", command: cmd, path: plan.path }];
    assert.equal(observe(item).skill, null, cmd);
  }
  for (const reader of ["head -n0", "head -c 0", "tail -0", "tail --lines=0"]) {
    const item = command("cat ./copy.md; " + reader + " " + path, text(plan));
    item.commandActions = [{ type: "read", path: plan.path }];
    assert.equal(observe(item).skill, null, reader);
  }
  assert.deepEqual(observe(command('cat "' + review.path + '"; printf "\\n--- UI ---\\n"; cat ' + path,
    text(review) + "\n--- UI ---\n" + text(plan))).reads, [review.name, plan.name]);
  assert.equal(observe(command("cat " + path + "; head -n0 ./other.md", text(plan))).skill, plan.name);
});
