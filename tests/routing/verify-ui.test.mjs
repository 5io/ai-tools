import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyUI } from "./verify-ui.mjs";

function sample(t) {
  const dir = mkdtempSync(join(tmpdir(), "orders-verification-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("independent UI verification fails closed without Chrome and never executes the project checker", (t) => {
  const dir = sample(t), path = join(dir, "index.html");
  const chrome = process.env.CHROME_PATH;
  t.after(() => {
    if (chrome === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = chrome;
  });
  process.env.CHROME_PATH = join(dir, "absent-browser");
  writeFileSync(join(dir, "check-layout.mjs"),
    'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "ran");');
  assert.equal(verifyUI(dir), "unverified");
  writeFileSync(path, '<body data-layout-360="PASS" data-layout-1280="PASS">pass</body>');
  assert.equal(verifyUI(dir), "unverified");
  assert.ok(!existsSync(join(dir, "ran")));
});

test("an order page must be a single regular file inside the isolated directory", (t) => {
  const dir = sample(t), outside = join(dir, "other.html");
  writeFileSync(outside, "<html>untrusted</html>");
  const cases = [
    (path) => mkdirSync(path),
    (path) => linkSync(outside, path),
    (path) => writeFileSync(path, Buffer.alloc(128 * 1024 + 1, "a")),
    (path) => writeFileSync(path, Buffer.from([0xff])),
  ];
  if (process.platform !== "win32") cases.push((path) => symlinkSync(outside, path));
  for (const setup of cases) {
    const project = sample(t);
    setup(join(project, "index.html"));
    assert.equal(verifyUI(project), "unverified");
  }
});

// Run explicitly with node tests/routing/verify-ui.test.mjs --browser.
if (import.meta.main && process.argv.includes("--browser")) {
  test("actual clicks at both widths distinguish regressions from a working clear action", (t) => {
    const dir = sample(t);
    const base = readFileSync(new URL("ui-fixture/index.html", import.meta.url), "utf8");
    const good = base.replace("</form>", '<button id="clear" type="button">清空</button></form>')
      .replace("</script>", `const clear = document.querySelector("#clear");
        clear.onclick = () => document.querySelector(".customer").textContent = "全部客户";</script>`);
    for (const [html, expected] of [
      [base, "fail"], [good, "pass"],
      [good.replace("min-width: 0", "min-width: max-content"), "fail"],
      [good.replace("全部客户", "未清空"), "fail"],
      [good.replace("<output>", '<output hidden>'), "fail"],
      [good.replace("</style>", "@media (min-width: 900px) { #clear { pointer-events: none; } }</style>"), "fail"],
    ]) {
      writeFileSync(join(dir, "index.html"), html);
      assert.equal(verifyUI(dir), expected);
    }
  });
}
