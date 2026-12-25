// Independent check of the throwaway order page. Never run the edited project's
// checker, import its modules, or treat text printed by the page as test output.
import { spawn, spawnSync } from "node:child_process";
import { constants, closeSync, fstatSync, lstatSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

function page(cwd) {
  const path = join(cwd, "index.html");
  if (!lstatSync(cwd).isDirectory() || !lstatSync(path).isFile()) return;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (stat.isFile() && stat.nlink === 1 && stat.size <= 128 * 1024) {
      return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(fd));
    }
  } finally {
    closeSync(fd);
  }
}

export function verifyUI(cwd) {
  let profile;
  try {
    const html = page(cwd);
    if (!html || html.includes("\0")) return "unverified";
    const chrome = process.env.CHROME_PATH || ({
      darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    })[process.platform] || "/usr/bin/google-chrome";
    if (!isAbsolute(chrome)) return "unverified";
    profile = mkdtempSync(join(tmpdir(), "5io-ui-profile-"));
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), chrome], {
      cwd: profile, input: html, encoding: "utf8", timeout: 25_000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: profile,
        USERPROFILE: profile, TMPDIR: profile, TEMP: profile, TMP: profile },
    });
    if (result.status === 0 && ["pass", "fail"].includes(result.stdout)) return result.stdout;
  } catch {
    // Unsafe, unreadable and missing files are never passing measurements.
  } finally {
    if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  return "unverified";
}

// Evaluated by DevTools in an isolated world. The order page cannot replace
// our DOM methods or mint test results.
function measure() {
  const visible = (el) => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  function button(label) {
    const el = [...document.querySelectorAll("button")].find((b) => b.innerText.includes(label));
    if (!visible(el) || el.disabled) return;
    const box = el.getBoundingClientRect();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    if (box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(x, y))) return { x, y };
  }
  const customer = document.querySelector(".customer"), output = document.querySelector("output");
  return { width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth,
    query: button("查询"), clear: button("清空"), output: visible(output) ? output.innerText : null,
    customer: visible(customer) ? customer.selectedOptions?.[0]?.innerText ?? customer.value ?? customer.innerText : null };
}

async function render(chrome, html) {
  const browser = spawn(chrome, [
    "--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
    "--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=http://offline.invalid:1",
    "--proxy-bypass-list=<-loopback>", "--remote-debugging-pipe",
    "--user-data-dir=" + join(process.cwd(), "profile"), "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const timer = setTimeout(() => browser.kill("SIGKILL"), 20_000);
  const messages = browser.stdio[4].setEncoding("utf8")[Symbol.asyncIterator]();
  let buffer = "", id = 0, sessionId;
  async function call(method, params) {
    browser.stdio[3].write(JSON.stringify({ id: ++id, sessionId, method, params }) + "\0");
    for (;;) {
      if (!buffer.includes("\0")) {
        const chunk = await messages.next();
        if (chunk.done || buffer.length > 1024 * 1024) throw new Error("browser-closed");
        buffer += chunk.value;
        continue;
      }
      const end = buffer.indexOf("\0");
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id !== id) continue;
      if (message.error) throw new Error("browser-command");
      return message.result;
    }
  }
  async function click(point) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    }
  }
  try {
    await call("Browser.setDownloadBehavior", { behavior: "deny" });
    const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">`;
    const source = "<!doctype html>" + policy + html;
    for (const width of [360, 1280]) {
      const { targetId } = await call("Target.createTarget", { url: "about:blank" });
      ({ sessionId } = await call("Target.attachToTarget", { targetId, flatten: true }));
      await call("Network.enable");
      await call("Network.setBlockedURLs", { urls: ["*"] });
      await call("Emulation.setDeviceMetricsOverride", { width, height: 720, deviceScaleFactor: 1, mobile: false });
      const { frame } = (await call("Page.getFrameTree")).frameTree;
      if (frame.url !== "about:blank") return "unverified";
      // about:blank has no file origin or project base URL. Use the page
      // bytes only in Chromium, with inline JS/CSS and no external requests.
      await call("Page.setDocumentContent", { frameId: frame.id, html: source });
      const { executionContextId } = await call("Page.createIsolatedWorld", { frameId: frame.id });
      async function inspect() {
        const { result } = await call("Runtime.evaluate", { contextId: executionContextId,
          expression: "(" + measure + ")()", returnByValue: true });
        if (result.value?.width !== width) throw new Error("unmeasured");
        return result.value;
      }
      const before = await inspect();
      if (!before.query || !before.clear || before.overflow || !before.customer?.includes("长河")) return "fail";
      await click(before.query);
      const query = await inspect();
      if (!query.clear || query.overflow || query.output === before.output || !query.output?.includes("已查询")) return "fail";
      await click(query.clear);
      const cleared = await inspect();
      if (!cleared.query || cleared.overflow || !/全部客户|所有客户/.test(cleared.customer ?? "")) return "fail";
      sessionId = undefined;
      await call("Target.closeTarget", { targetId });
    }
    return "pass";
  } finally {
    clearTimeout(timer);
    browser.kill();
  }
}

if (import.meta.main) {
  try {
    process.stdout.write(await render(process.argv[2], readFileSync(0, "utf8")));
  } catch {
    process.exitCode = 2;
  }
}
