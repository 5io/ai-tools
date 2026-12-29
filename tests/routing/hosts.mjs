import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isolatedGitConfig } from "../git-config.mjs";

const source = fileURLToPath(new URL("../../", import.meta.url));
const hosts = ["codex", "claude"];
const main = import.meta.main ?? (process.argv[1] === fileURLToPath(import.meta.url));
const args = main ? process.argv.slice(2) : [];
const upgrade = args[0] === "--upgrade";
const [, previous, candidate] = upgrade ? args.splice(0, 3) : [];
if (args.length > 1 || (args.length && !hosts.includes(args[0])) ||
    (upgrade && (!/^v\d+\.\d+\.\d+$/.test(previous) || !/^[a-f0-9]{7,40}$/.test(candidate)))) {
  console.error("Usage: node tests/routing/hosts.mjs [--upgrade PREVIOUS_TAG CANDIDATE_SHA] [codex|claude]");
  process.exit(1);
}

function hostJson(output) {
  try {
    return JSON.parse(output);
  } catch {
    // A JSON parse error can quote the private prompt or host state.
    throw new Error("Invalid JSON from the host");
  }
}

export function codexSkills(output, skills) {
  const entries = hostJson(output).filter(({ role }) => role === "developer")
    .flatMap(({ content = [] }) => content.filter(({ type }) => type === "input_text"))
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
    ...isolatedGitConfig(root), GIT_TERMINAL_PROMPT: "0",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1",
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, NO_COLOR: "1",
  };
  for (const dir of [env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, target]) mkdirSync(dir, { recursive: true });
  function command(program, args, cwd = root) {
    const result = spawnSync(program, args, { cwd, env, encoding: "utf8", timeout: 30_000 });
    if (result.error) throw result.error;
    // Never relay raw host output, even on failure.
    if (result.status !== 0) throw new Error(`${program} ${args.join(" ")} failed (${result.signal ?? result.status})`);
    return result.stdout;
  }
  const run = (args, cwd) => command(host, args, cwd);
  const id = "5io@ai-tools";
  function install(location) {
    run(["plugin", "marketplace", "add", location]);
    run(["plugin", host === "codex" ? "add" : "install", id]);
  }
  function check(version) {
    if (version) {
      const installed = host === "codex"
        ? hostJson(run(["plugin", "list", "--marketplace", "ai-tools", "--json"])).installed.find((p) => p.pluginId === id)
        : hostJson(run(["plugin", "list", "--json"])).find((p) => p.id === id);
      assert.ok(installed?.enabled && installed.version === version, `Expected enabled ${id} at ${version}`);
    }
    const skills = join(market, "plugins/workflows/skills");
    const expected = readdirSync(skills, { withFileTypes: true })
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    assert.ok(expected.length, "Missing source skills");
    assert.equal(readdirSync(target).length, 0, "Installation changed the empty target");
    const actual = host === "codex"
      ? codexSkills(run(["debug", "prompt-input"], target), skills)
      : claudeSkills(run(["plugin", "details", id], target));
    assert.equal(readdirSync(target).length, 0, "Discovery changed the empty target");
    assert.deepEqual(actual.sort(), expected);
    console.log(`PASS ${host}${version ? " " + version : ""} (${actual.length} skills): ${actual.join(", ")}`);
  }

  const catalog = host === "codex" ? ".agents/plugins/marketplace.json" : ".claude-plugin/marketplace.json";
  if (upgrade) {
    // Both hosts recognize an HTTPS URL as a Git marketplace. Git may only
    // access files, and resolves this URL to the same disposable repository.
    const location = "https://example.invalid/5io/ai-tools.git";
    Object.assign(env, {
      GIT_ALLOW_PROTOCOL: "file", GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${pathToFileURL(market).href}.insteadOf`, GIT_CONFIG_VALUE_0: location,
    });
    command("git", ["init", "--initial-branch=main", market]);
    const git = (...args) => command("git", args, market);
    function advance(ref) {
      const sha = command("git", ["rev-parse", "--verify", `${ref}^{commit}`], source).trim();
      git("fetch", "--no-tags", source, sha);
      const tree = git("ls-tree", "-r", "FETCH_HEAD", "--", ".agents", ".claude-plugin", "plugins");
      assert.ok(!/^(120000|160000) /m.test(tree), "Unexpected symlink or submodule in marketplace");
      git("merge", "--ff-only", "FETCH_HEAD");
      assert.equal(git("rev-parse", "HEAD").trim(), sha);
      return JSON.parse(readFileSync(join(market, "plugins/workflows/plugin.json"), "utf8")).version;
    }
    const baseline = advance("refs/tags/" + previous);
    assert.equal("v" + baseline, previous, "Tag and released manifest differ");
    install(location);
    check(baseline);
    const next = advance(candidate);
    assert.ok(/^\d+\.\d+\.\d+$/.test(next) && next.localeCompare(baseline, "en", { numeric: true }) > 0,
      "Candidate must use a newer version");
    if (host === "codex") {
      run(["plugin", "marketplace", "upgrade", "ai-tools"]);
    } else {
      run(["plugin", "marketplace", "update", "ai-tools"]);
      run(["plugin", "update", id]);
    }
    check(next);
    return;
  }
  for (const path of [catalog, "plugins/workflows"]) {
    cpSync(join(source, path), join(market, path), {
      recursive: true,
      filter(file) {
        assert.ok(!lstatSync(file).isSymbolicLink(), "Marketplace fixture cannot include symbolic links");
        return true;
      },
    });
  }
  install(market);
  check();
}

if (main) {
  let verified = 0;
  for (const host of args.length ? args : hosts) {
    const root = mkdtempSync(join(tmpdir(), "5io-host-"));
    try {
      verify(host, root);
      verified++;
    } catch (error) {
      if (!upgrade && error.code === "ENOENT" && error.path === host) {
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
}
