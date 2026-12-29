import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { observeTurn } from "./evidence.mjs";

export const source = fileURLToPath(new URL("../../plugins/workflows/skills/", import.meta.url));
const names = readdirSync(source, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

// Do not silently test the user's cached release in place of a candidate, or
// let another installation with the same name count as a successful selection.
export function checkCatalog(skills, candidate) {
  const enabled = skills.filter((s) => s.enabled && names.includes(s.name.replace(/^5io:/, "")));
  // Older releases shipped only the nine workflows. A disabled, missing
  // from discovery, or mixed-in UI installation must not look like one.
  const legacy = !candidate && !skills.some((s) => s.name.replace(/^5io:/, "") === "5io-ui-design") &&
    enabled.length > 0 && !existsSync(join(dirname(enabled[0].path), "../5io-ui-design/SKILL.md"));
  const expected = legacy ? names.filter((name) => name !== "5io-ui-design") : names;
  if (enabled.length !== expected.length) throw new Error("unexpected-catalog");
  const digest = createHash("sha256");
  let matchesSource = !legacy;
  const catalog = expected.map((name) => {
    const entry = enabled.find((s) => s.name === (candidate ? name : "5io:" + name));
    if (!entry || (candidate ? entry.pluginId : entry.pluginId !== "5io@ai-tools")) throw new Error("wrong-plugin");
    const path = realpathSync(entry.path);
    if (basename(path) !== "SKILL.md" || basename(dirname(path)) !== name ||
        (candidate && path !== realpathSync(join(candidate, name, "SKILL.md")))) throw new Error("wrong-entry");
    const text = readFileSync(path, "utf8");
    const desc = text.match(/^description: (".*")\r?$/m);
    if (!desc || JSON.parse(desc[1]) !== entry.description) throw new Error("stale-description");
    if (text !== readFileSync(join(source, name, "SKILL.md"), "utf8")) matchesSource = false;
    digest.update(name).update(text);
    const references = [];
    if (name === "5io-ui-design") {
      for (const id of ["ui-design", "design-systems", "visual-verification", "product-patterns", "rust-ui"]) {
        const file = join("references", id + ".md");
        const reference = join(dirname(path), file);
        const body = existsSync(reference) ? readFileSync(reference, "utf8") : null;
        if (body !== readFileSync(join(source, name, file), "utf8")) matchesSource = false;
        digest.update(id).update(body ?? "");
        if (body) references.push({ name: id, path: reference });
      }
    }
    return { name, path, references };
  });
  if (candidate && !matchesSource) throw new Error("stale-candidate");
  return { catalog, matchesSource, snapshot: digest.digest("hex").slice(0, 12) };
}

// A single stdio connection serves one ephemeral conversation. There is only
// one outstanding request. Never print server messages, prompts or tool output.
export function connect(cwd, candidate, scratch, hostBrowser = false) {
  const args = ["app-server", "--stdio"];
  if (candidate) args.push("-c", "plugins.5io@ai-tools.enabled=false");
  if (hostBrowser && scratch) {
    // Codex filters the environment of stdio MCP servers. Keep automatically
    // named Playwright artifacts outside the model's project for this run.
    args.push("-c", "mcp_servers.playwright.env.PLAYWRIGHT_MCP_OUTPUT_DIR=" +
      JSON.stringify(join(scratch, "browser-output")));
  }
  const env = Object.fromEntries(["PATH", "HOME", "USERPROFILE", "SystemRoot", "APPDATA", "LOCALAPPDATA",
    "TMPDIR", "TEMP", "TMP", "LANG", "CODEX_HOME"].map((key) => [key, process.env[key]]));
  if (scratch) Object.assign(env, { TMPDIR: scratch, TMP: scratch, TEMP: scratch });
  const child = spawn("codex", args, { cwd, env, stdio: ["pipe", "pipe", "ignore"] });
  const closed = once(child, "close").catch(() => {});
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.on("error", () => child.kill());
  const send = (message) => child.stdin.write(JSON.stringify(message) + "\n");
  let id = 0;
  async function receive() {
    const { done, value } = await lines.next();
    if (done) throw new Error("server-closed");
    const msg = JSON.parse(value);
    if (msg.method && msg.id != null) throw new Error("unexpected-server-request");
    return msg;
  }
  async function call(method, params, pending) {
    send({ id: ++id, method, params });
    for (;;) {
      const msg = await receive();
      if (msg.id !== id) {
        if (pending && msg.params?.threadId === params.threadId) pending.push(msg);
        continue;
      }
      if (msg.error) throw new Error("rpc-" + method);
      return msg.result;
    }
  }
  async function turn(threadId, prompt, sandboxPolicy, approvalPolicy, onCompleted) {
    const input = [{ type: "text", text: prompt }];
    const pending = [];
    const { turn } = await call("turn/start", { threadId, input, effort: "medium", sandboxPolicy, approvalPolicy }, pending);
    return collectTurn(threadId, turn.id, () => pending.shift() ?? receive(), onCompleted);
  }
  return {
    call, send, turn,
    async close() {
      child.stdin.end();
      child.kill();
      await closed;
    },
  };
}

// A command's final item may omit its output after streaming it in chunks.
// Never carry evidence across thread, turn or command boundaries.
export async function collectTurn(threadId, turnId, receive, onCompleted) {
  const items = [], output = new Map(), started = new Map();
  // A full turn snapshot can contain more output than item/completed.
  // Ambiguous IDs and other kinds of items cannot supply command evidence.
  function uniqueItems(list) {
    const index = new Map();
    for (const item of list) {
      if (typeof item?.id === "string" && item.id.trim()) index.set(item.id, index.has(item.id) ? null : item);
    }
    return index;
  }
  for (;;) {
    const { method, params } = await receive();
    if (params?.threadId !== threadId) continue;
    if (method === "turn/completed" && params.turn.id === turnId) {
      if (params.turn.status !== "completed") {
        // Reduce opaque server failures to safe categories. Never emit the original message.
        const error = JSON.stringify(params.turn.error ?? {});
        if (/usageLimitExceeded|rateLimit|quota|usage limit|\b429\b/i.test(error)) throw new Error("model-limit");
        if (/unauthorized|authentication|\b401\b/i.test(error)) throw new Error("model-auth");
        if (/not supported|model_not_found|invalid model/i.test(error)) throw new Error("model-unavailable");
        if (/connection|network|streamDisconnected|timeout|timed out|error sending request/i.test(error)) {
          throw new Error("model-connection");
        }
        throw new Error("turn-failed");
      }
      const completed = items.filter(Boolean);
      if (params.turn.itemsView === "full" && Array.isArray(params.turn.items)) {
        const final = uniqueItems(params.turn.items);
        for (const [id, item] of uniqueItems(completed)) {
          const last = final.get(id);
          if (item?.type !== "commandExecution" || last?.type !== item.type ||
              item.status !== "completed" || last.status !== "completed" ||
              item.source === "userShell" || item.source !== last.source ||
              (item.exitCode != null && item.exitCode !== 0) || (last.exitCode != null && last.exitCode !== 0) ||
              typeof item.command !== "string" || !item.command.trim() || item.command !== last.command ||
              typeof item.cwd !== "string" || !item.cwd.trim() || item.cwd !== last.cwd) continue;
          const text = last.aggregatedOutput;
          if (typeof text === "string" && text.trim() && text !== item.aggregatedOutput && text !== item.streamedOutput) {
            item.finalOutput = text;
          }
        }
      }
      return completed;
    }
    if (params.turnId !== turnId) continue;
    if (method === "item/started" && params.item.type === "commandExecution") {
      // Parallel reads can finish in reverse order. Reserve a slot only,
      // never count the start event or its contents as evidence.
      const { id } = params.item;
      if (id && !started.has(id)) {
        started.set(id, items.length);
        items.push(null);
      }
    } else if (method === "item/commandExecution/outputDelta") {
      output.set(params.itemId, (output.get(params.itemId) ?? "") + params.delta);
    } else if (method === "item/completed") {
      const item = { ...params.item };
      delete item.finalOutput;
      onCompleted?.(item);
      if (item.type === "commandExecution" && output.has(item.id)) {
        const stream = output.get(item.id);
        if (!item.aggregatedOutput) item.aggregatedOutput = stream;
        else if (stream !== item.aggregatedOutput) item.streamedOutput = stream;
      }
      output.delete(item.id);
      if (item.type === "commandExecution" && started.has(item.id)) {
        items[started.get(item.id)] = item;
        started.delete(item.id);
      } else {
        items.push(item);
      }
    }
  }
}

async function initialize(client, browser) {
  const init = await client.call("initialize", { clientInfo: { name: "routing-check", version: "1" },
    ...(browser && { capabilities: { experimentalApi: true } }) });
  client.send({ method: "initialized" });
  return init;
}

// Check the unmodified host before applying a process-local output directory.
// Setting a nested MCP key on a clean installation creates an invalid server.
export async function requireBrowserTools(client) {
  await initialize(client, true);
  let cursor;
  do {
    const page = await client.call("mcpServerStatus/list", { cursor, limit: 100 });
    if (page.data.some(({ name, tools }) => name === "playwright" &&
        ["browser_navigate", "browser_resize", "browser_click"].every((tool) => tools?.[tool]))) return;
    cursor = page.nextCursor;
  } while (cursor);
  throw new Error("browser-tools-unavailable");
}

export async function startSession(client, cwd, candidate, model, scratch, previewUrl) {
  if (previewUrl && (!scratch || !candidate ||
      !/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]{36}\/index\.html$/.test(previewUrl))) throw new Error("unsafe-preview");
  const init = await initialize(client, previewUrl);
  if (candidate) await client.call("skills/extraRoots/set", { extraRoots: [candidate] });
  async function inventory(forceReload) {
    const { data } = await client.call("skills/list", { cwds: [cwd], forceReload });
    return checkCatalog(data[0].skills, candidate);
  }
  const { catalog, matchesSource, snapshot } = await inventory(true);
  const version = candidate ? undefined :
    JSON.parse(readFileSync(join(dirname(catalog[0].path), "../../plugin.json"), "utf8")).version;
  const response = await client.call("thread/start", {
    cwd, model, ephemeral: true, sandbox: "read-only", approvalPolicy: "never",
    ...(previewUrl && { approvalsReviewer: "auto_review" }),
  });
  if (previewUrl && response.approvalsReviewer !== "auto_review") throw new Error("missing-host-reviewer");
  if (!response.thread.ephemeral || response.sandbox.type !== "readOnly" || response.approvalPolicy !== "never") {
    throw new Error("unsafe-session");
  }
  if (scratch && (!candidate || realpathSync(response.cwd) !== cwd || realpathSync(scratch) !== scratch ||
      scratch !== join(dirname(cwd), "scratch") || basename(cwd) !== "reports")) throw new Error("unsafe-workspace");
  return {
    info: { cli: init.userAgent?.match(/\d+\.\d+\.\d+/)?.[0], model: response.model, version, snapshot, matchesSource,
      skillCount: catalog.length, hasUI: catalog.some((entry) => entry.name === "5io-ui-design") },
    async checkInventory() {
      const current = await inventory(false);
      if (current.snapshot !== snapshot || current.catalog.some(({path}, i) => path !== catalog[i].path)) {
        throw new Error("catalog-changed");
      }
    },
    async observe(prompt, writable = false, resetPreview) {
      if (writable && !scratch) throw new Error("unsafe-workspace");
      // A turn override persists in the host. Explicitly restore read-only
      // for the next turn. Never grant the shared /tmp or login directory.
      const policy = writable ? { type: "workspaceWrite", writableRoots: [scratch], networkAccess: false,
        excludeSlashTmp: true, excludeTmpdirEnvVar: true } :
        scratch ? { type: "readOnly", networkAccess: false } : undefined;
      // "never" rejects MCP requests before the browser sees the preview.
      // Only the host may review them. No approval replies come from this client.
      const approvals = previewUrl && writable ? { granular: {
        sandbox_approval: false, rules: false, skill_approval: false, request_permissions: false, mcp_elicitations: true,
      } } : previewUrl ? "never" : undefined;
      // Expire the old page while the turn runs. Reverting to identical
      // HTML must not restore evidence from before the last patch.
      const onCompleted = resetPreview && ((item) => {
        if (item.type === "fileChange" && item.status === "completed" &&
            item.changes?.some(({ path }) => path && resolve(cwd, path) === join(cwd, "index.html"))) resetPreview();
      });
      return observeTurn(await client.turn(response.thread.id, prompt, policy, approvals, onCompleted),
        catalog, cwd, writable, previewUrl);
    },
  };
}
