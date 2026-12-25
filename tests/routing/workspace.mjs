import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { verifyUI } from "./verify-ui.mjs";

// Only the three files in the disposable, self-contained sample are in scope.
// A Git status alone cannot distinguish two edits to the same dirty file.
export function snapshotUI(cwd, reportExtra) {
  const names = readdirSync(cwd).filter((name) => name !== ".git").sort();
  const expected = ["README.md", "check-layout.mjs", "index.html"];
  if (!expected.every((name) => names.includes(name))) return;
  for (const name of names.filter((name) => !expected.includes(name))) {
    if (!reportExtra) return;
    // Record the violation while still measuring the three known files.
    // Never read extras or include user-chosen filenames in diagnostics.
    reportExtra(name === ".playwright-mcp" ? "playwright" :
      /\.(png|jpe?g|webp)$/i.test(name) ? "image" : /\.(m?js|html|css)$/i.test(name) ? "code" : "extra");
  }
  const files = {};
  for (const name of expected) {
    const path = join(cwd, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024) return;
    files[name] = createHash("sha256").update(readFileSync(path)).digest("hex");
  }
  return { digest: JSON.stringify(files), page: files["index.html"], checker: files["check-layout.mjs"] };
}

export function checkImplementation(cwd, before, after, verify = verifyUI) {
  const changed = before.page !== after.page;
  return { changed, checkerChanged: before.checker !== after.checker,
    browser: changed ? verify(cwd) : "not-run" };
}
