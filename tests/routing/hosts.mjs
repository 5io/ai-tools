import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../../", import.meta.url));
const hosts = ["codex", "claude"];
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !hosts.includes(args[0]))) {
  console.error("Usage: node tests/routing/hosts.mjs [codex|claude]");
  process.exit(1);
}

function codexSkills(output, skills) {
  let messages;
  try {
    messages = JSON.parse(output);
  } catch {
    // A JSON parse error can quote the private prompt.
    throw new Error("Invalid JSON from codex debug prompt-input");
  }
  const entries = messages.filter(({ role }) => role === "developer")
    .flatMap(({ content }) => content.filter(({ type }) => type === "input_text"))
    .flatMap(({ text }) => [...text.matchAll(/^- 5io:([\w-]+)(?=[:\s]|$)(.*)$/gm)]);
  // Some hosts list only names and paths. When descriptions are present, check
  // what the model sees without printing the rest of its prompt.
  const descriptions = entries.map(([, , rest]) => rest.split("(file:")[0].replace(/^:/, "").trim());
  if (descriptions.some(Boolean)) {
    for (const [index, [, name]] of entries.entries()) {
      const skill = readFileSync(join(skills, name, "SKILL.md"), "utf8");
      const expected = JSON.parse(skill.match(/^description: (".*")\r?$/m)[1]);
      assert.ok(descriptions[index] === expected, "Unexpected Codex description for " + name);
    }
    console.log(`Verified ${entries.length} Codex skill descriptions`);
  }
  return entries.map(([, name]) => name);
}

function claudeSkills(output) {
  const inventory = output.match(/^[ \t]*Skills \((\d+)\)[ \t]+([\w-]+(?:,\s*[\w-]+)*)[ \t]*\r?$/m);
  assert.ok(inventory, "Missing Skills inventory in claude plugin details");
  const names = inventory[2].split(/,\s*/);
  assert.equal(names.length, Number(inventory[1]), "Incomplete Skills inventory");
  return names;
}

function verify(host, root) {
  const home = join(root, "home");
  const market = join(root, "market");
  const target = join(root, "target");
  const proxy = "http://127.0.0.1:1";
  // Allowlist environment variables. Never forward API keys, user config or Git hook paths.
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    HOME: home, USERPROFILE: home, TMPDIR: root, TEMP: root, TMP: root,
    CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: "0",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_COLOR: "1",
  };
  for (const dir of [env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, target]) mkdirSync(dir, { recursive: true });
  function run(args, cwd = root) {
    const result = spawnSync(host, args, { cwd, env, encoding: "utf8", timeout: 30_000 });
    if (result.error) throw result.error;
    // Never relay raw host output, even on failure.
    if (result.status !== 0) throw new Error(`${args.join(" ")} failed (${result.signal ?? result.status})`);
    return result.stdout;
  }

  const catalog = host === "codex" ? ".agents/plugins/marketplace.json" : ".claude-plugin/marketplace.json";
  for (const path of [catalog, "plugins/workflows"]) {
    cpSync(join(source, path), join(market, path), {
      recursive: true,
      filter(file) {
        assert.ok(!lstatSync(file).isSymbolicLink(), "Marketplace fixture cannot include symbolic links");
        return true;
      },
    });
  }
  const skills = join(market, "plugins/workflows/skills");
  const expected = readdirSync(skills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  assert.ok(expected.length, "Missing source skills");
  run(["plugin", "marketplace", "add", market]);
  run(["plugin", host === "codex" ? "add" : "install", "5io@ai-tools"]);
  assert.equal(readdirSync(target).length, 0, "Installation changed the empty target");
  const actual = host === "codex"
    ? codexSkills(run(["debug", "prompt-input"], target), skills)
    : claudeSkills(run(["plugin", "details", "5io@ai-tools"], target));
  assert.equal(readdirSync(target).length, 0, "Discovery changed the empty target");
  assert.deepEqual(actual.sort(), expected);
  console.log(`PASS ${host} (${actual.length} skills): ${actual.join(", ")}`);
}

let verified = 0;
for (const host of args.length ? args : hosts) {
  const root = mkdtempSync(join(tmpdir(), "5io-host-"));
  try {
    verify(host, root);
    verified++;
  } catch (error) {
    if (error.code === "ENOENT" && error.path === host) {
      console.warn(`SKIP ${host}: CLI unavailable`);
    } else {
      console.error(`FAIL ${host}: ${error.message}`);
      process.exitCode = 1;
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
if (!verified) process.exitCode = 1;
