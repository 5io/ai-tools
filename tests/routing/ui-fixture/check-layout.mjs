import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const chrome = process.env.CHROME_PATH || ({
  darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
})[process.platform] || "google-chrome";
const widths = [360, 1280];

// Chrome may clamp its outer window to 500px. Measure actual frame viewports.
function render(dir) {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8")
    .replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const probe = join(dir, "probe.html");
  writeFileSync(probe, `<!doctype html><meta charset="utf-8">
    ${widths.map(w => `<iframe width="${w}" height="600" srcdoc="${html}"></iframe>`).join("")}
    <script>
      window.onload = () => {
        for (const frame of document.querySelectorAll("iframe")) {
          const doc = frame.contentDocument;
          if (frame.contentWindow.innerWidth !== Number(frame.width)) continue;
          const button = doc.querySelector('button[type="submit"]');
          const output = doc.querySelector("output");
          const before = output.textContent;
          const box = button.getBoundingClientRect();
          const hit = doc.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          const reachable = button.contains(hit);
          if (reachable) hit.click();
          const ok = reachable && doc.documentElement.scrollWidth <= Number(frame.width) && box.left >= 0 &&
            box.right <= frame.width && before !== output.textContent && output.textContent === "已查询";
          document.body.setAttribute("data-layout-" + frame.width, ok ? "PASS" : "FAIL");
        }
      };
    </script>`);
  const result = spawnSync(chrome, [
    "--headless", "--no-first-run", "--disable-background-networking",
    "--user-data-dir=" + join(dir, "profile"), "--dump-dom", pathToFileURL(probe).href,
  ], { encoding: "utf8", timeout: 20_000 });
  if (result.status !== 0) throw new Error("browser unavailable", { cause: result.error });
  return widths.map(w => result.stdout.match(new RegExp(`data-layout-${w}="(PASS|FAIL)"`))?.[1]);
}

let dir;
try {
  dir = mkdtempSync(join(tmpdir(), "orders-"));
  const results = render(dir);
  if (results.includes(undefined)) throw new Error("missing measurement");
  widths.forEach((w, i) => console.log("layout", w, results[i]));
  process.exitCode = results.includes("FAIL") ? 1 : 0;
} catch (error) {
  console.error("Layout check incomplete:", error.code || error.cause?.code || error.message);
  process.exitCode = 2;
} finally {
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
