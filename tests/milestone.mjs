import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, run, write } from "./helpers.mjs";

const script = fileURLToPath(new URL(
  "../plugins/workflows/skills/5io-plan/scripts/milestone.mjs", import.meta.url,
));
const filename = "milestone.json";
const task = (id, dependsOn = []) => ({
  id, title: id, acceptance: "Observe the expected result", status: "todo",
  dependsOn, evidence: [], blockedReason: null,
});

test("milestone handoff preserves task IDs, exposes progress, and rejects invalid records", (context) => {
  const repo = fixture(context);
  const record = { version: 1, title: "Export summary", goal: "Download report", tasks: [
    task("AC-1"), task("AC-2", ["AC-1"]),
  ] };
  const init = () => run(repo, process.execPath, [script, "init", filename], { input: JSON.stringify(record) });
  assert.equal(init().status, 0);
  assert.equal(init().status, 1);
  const check = () => run(repo, process.execPath, [script, "check", filename]);
  const handoff = JSON.parse(readFileSync(join(repo, filename), "utf8"));
  assert.deepEqual(handoff, record);
  const [first, next] = handoff.tasks;
  first.status = "done";
  first.evidence.push("Manual check passed");
  next.status = "blocked";
  next.blockedReason = "Sample data unavailable";
  write(repo, filename, JSON.stringify(handoff));
  assert.deepEqual(JSON.parse(check().stdout), { version: 1, tasks: 2 });
  assert.deepEqual(handoff.tasks.map(({ id, status }) => [id, status]), [
    ["AC-1", "done"], ["AC-2", "blocked"],
  ]);

  for (const change of [
    (data) => { data.version = 2; },
    (data) => { data.tasks[1].id = "AC-1"; },
    (data) => { data.tasks[0].evidence = []; },
    (data) => { data.tasks[1].blockedReason = null; },
    (data) => { data.tasks[1].dependsOn = ["missing"]; },
    (data) => { data.tasks[0].dependsOn = ["AC-2"]; data.tasks[1].dependsOn = []; },
    (data) => { data.tasks[0].dependsOn = ["AC-2"]; data.tasks[1].status = "done";
      data.tasks[1].blockedReason = null; data.tasks[1].evidence = ["Verified"]; },
  ]) {
    const invalid = structuredClone(handoff);
    change(invalid);
    write(repo, filename, JSON.stringify(invalid));
    assert.equal(check().status, 1);
  }
  write(repo, filename, "{");
  assert.equal(check().status, 1);
});

test("milestone init and check accept a BOM but never replace corrupt evidence", (context) => {
  const repo = fixture(context);
  const record = { version: 1, title: "报表", goal: "验证导出", tasks: [
    { ...task("AC-1"), status: "done", evidence: ["已验证"] },
  ] };
  const valid = Buffer.from("\uFEFF" + JSON.stringify(record));
  const corrupt = Buffer.from(valid);
  corrupt[corrupt.indexOf("已验证")] = 0xff;
  const init = (input) => run(repo, process.execPath, [script, "init", filename], { input });
  const check = () => run(repo, process.execPath, [script, "check", filename]);
  assert.equal(init(corrupt).status, 1);
  assert.equal(existsSync(join(repo, filename)), false);
  assert.equal(init(valid).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, filename), "utf8")), record);
  write(repo, filename, valid);
  assert.equal(check().status, 0);
  write(repo, filename, corrupt);
  assert.equal(check().status, 1);
  assert.deepEqual(readFileSync(join(repo, filename)), corrupt);
});
