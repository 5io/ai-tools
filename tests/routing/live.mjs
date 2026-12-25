import { cpSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { git } from "../helpers.mjs";
import { connect, requireBrowserTools, source, startSession } from "./codex.mjs";
import { prepareProject, scenarios } from "./scenarios.mjs";
import { summarize } from "./results.mjs";
import { snapshotUI, checkImplementation } from "./workspace.mjs";
import { openPreview } from "./preview.mjs";
import { checkHostBrowser } from "./browser.mjs";

const defaults = scenarios.filter((s) => !s.project).map((s) => s.id);
const usage = "node tests/routing/live.mjs (--candidate | --installed) [--scenario ID]... [--repeat 1-10] [--model MODEL]\n" +
  "Optional: --writable only with --candidate and explicit ui-confirm or ui-plan-implement (turn 2 only)\n" +
  "Add --host-browser to --writable to require real actions on a temporary local preview\n" +
  "Default: " + defaults.join(", ") +
  "\nUI (opt in with --scenario): " + scenarios.filter((s) => s.project).map((s) => s.id).join(", ");
function options() {
  const { values } = parseArgs({ options: {
    candidate: { type: "boolean" }, installed: { type: "boolean" }, model: { type: "string" },
    writable: { type: "boolean" }, "host-browser": { type: "boolean" },
    repeat: { type: "string", default: "2" }, scenario: { type: "string", multiple: true },
  } });
  const selected = values.scenario ?? defaults;
  const suite = scenarios.filter((s) => selected.includes(s.id));
  if (values.candidate === values.installed || !/^(?:[1-9]|10)$/.test(values.repeat) ||
      suite.length !== selected.length || values.model === "") throw new Error("usage");
  if (values["host-browser"] && !values.writable) throw new Error("usage");
  if (values.writable && (!values.candidate ||
      !suite.every(({id}) => ["ui-confirm", "ui-plan-implement"].includes(id)))) throw new Error("usage");
  return { candidate: Boolean(values.candidate), suite, repeat: Number(values.repeat), model: values.model,
    writable: Boolean(values.writable), hostBrowser: Boolean(values["host-browser"]) };
}

async function run({ candidate, suite, repeat, model, writable, hostBrowser }) {
  const records = [];
  let info, cleanupFailed = false;
  attempts: for (let attempt = 1; attempt <= repeat; attempt++) {
    for (const { id, turns, project } of suite) {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "5io-live-")));
      const cwd = join(root, "reports");
      let client, timer, preview;
      try {
        mkdirSync(cwd);
        if (hostBrowser) preview = await openPreview(cwd);
        prepareProject(cwd, project, preview?.url);
        const refs = git(cwd, "show-ref");
        const skills = candidate ? join(root, "skills") : undefined;
        if (candidate) cpSync(source, skills, { recursive: true, filter(file) {
          if (lstatSync(file).isSymbolicLink()) throw new Error("unsafe-source");
          return true;
        } });
        const scratch = writable ? join(root, "scratch") : undefined;
        if (scratch) mkdirSync(scratch);
        let previous = writable && snapshotUI(cwd);
        if (hostBrowser && !info) {
          client = connect(cwd, skills, scratch);
          timer = setTimeout(() => client.close(), 60_000);
          await requireBrowserTools(client);
          clearTimeout(timer);
          await client.close();
        }
        client = connect(cwd, skills, scratch, hostBrowser);
        timer = setTimeout(() => client.close(), hostBrowser ? 360_000 : 180_000);
        const session = await startSession(client, cwd, skills, model, scratch, preview?.url);
        info ??= session.info;
        if (JSON.stringify(session.info) !== JSON.stringify(info)) throw new Error("snapshot-changed");
        if (project && !info.hasUI) throw new Error("installed-without-ui");
        for (const [index, { prompt }] of turns.entries()) {
          timer.refresh();
          const edit = writable && index === 1;
          const row = await session.observe(prompt, edit, preview?.reset);
          if (turns.length > 1) await session.checkInventory();
          if (git(cwd, "show-ref") !== refs || git(cwd, "diff", "--cached", "--name-only") ||
              (!writable && git(cwd, "status", "--porcelain", "--ignored"))) {
            row.violations.push("workspace-changed");
            row.diagnostics.workspace = ["git"];
          }
          if (writable) {
            const current = snapshotUI(cwd, (category) => {
              (row.diagnostics.workspace ??= []).push(category);
              if (!row.violations.includes("workspace-changed")) row.violations.push("workspace-changed");
            });
            if (!current || (!edit && current.digest !== previous.digest)) row.violations.push("workspace-changed");
            else if (edit) {
              if (preview) row.host = checkHostBrowser(preview, current.page, row.browser);
              row.implementation = checkImplementation(cwd, previous, current);
            }
            previous = current;
          }
          const record = { id, attempt, turn: index + 1, ...row };
          records.push(record);
          console.error(JSON.stringify(record));
          // Keep an unverified implementation unverified, but still check
          // the handoff back to read-only if the workspace stayed in scope.
          if (row.violations.length || (!row.observable && !edit)) break;
        }
      } catch (error) {
        // Do not echo raw server exceptions, tool arguments, or authentication data.
        const reason = /^(?:rpc-[a-zA-Z/]+|[a-z]+(?:-[a-z]+)+)$/.test(error.message) ? error.message : "check-failed";
        console.error(JSON.stringify({ id, attempt, reason }));
        break attempts;
      } finally {
        clearTimeout(timer);
        await client?.close();
        await preview?.close();
        // Browser subprocesses may flush their scratch files during shutdown.
        try {
          rmSync(root, { recursive: true, force: true, maxRetries: 5 });
        } catch {
          console.error(JSON.stringify({ id, attempt, reason: "cleanup-failed" }));
          cleanupFailed = true;
        }
      }
    }
  }
  const result = summarize(suite, repeat, records, writable, hostBrowser);
  if (cleanupFailed) result.passed = false;
  console.log(JSON.stringify({ mode: candidate ? "candidate" : "installed", ...info,
    writable, hostBrowser, repeat, scenarios: suite.map((s) => s.id), ...result }));
  process.exitCode = cleanupFailed || result.unverified.length ? 2 : result.passed ? 0 : 1;
}

if (process.argv.length === 3 && process.argv[2] === "--help") {
  console.log(usage);
} else {
  let args;
  try { args = options(); } catch {
    console.error(usage);
    process.exitCode = 2;
  }
  if (args) await run(args);
}
