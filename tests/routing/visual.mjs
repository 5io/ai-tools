// Opt in explicitly. Never start a browser or change the model sandbox in CI.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, run, write } from "../helpers.mjs";
import { prepareProject } from "./scenarios.mjs";

const cwd = mkdtempSync(join(tmpdir(), "5io-layout-"));
function check(stage, status, mobile) {
  const result = run(cwd, process.execPath, ["check-layout.mjs"]);
  if (result.status === 2) {
    console.error(result.stderr.trim());
    process.exitCode = 2;
    return false;
  }
  assert.equal(result.status, status, stage);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["layout 360 " + mobile, "layout 1280 PASS"], stage);
  console.log(stage, result.stdout.trim().replace(/\r?\n/g, ", "));
  return true;
}

try {
  prepareProject(cwd, "regression");
  if (check("changed", 1, "FAIL")) {
    write(cwd, "index.html", git(cwd, "show", "main:index.html"));
    check("baseline", 0, "PASS");
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
