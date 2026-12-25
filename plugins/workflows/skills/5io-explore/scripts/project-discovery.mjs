import { closeSync, lstatSync, openSync, opendirSync, readSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

// A linked worktree has a .git file. Never open it or run Git in the target.
function projectRoot(repo) {
  if (repo !== undefined) {
    if (!repo.trim() || !lstatSync(resolve(repo)).isDirectory()) throw new Error("Invalid project root");
    return resolve(repo);
  }
  const cwd = process.cwd();
  for (let dir = cwd; ; dir = dirname(dir)) {
    const marker = lstatSync(join(dir, ".git"), { throwIfNoEntry: false });
    if (marker?.isDirectory() || marker?.isFile()) return dir;
    if (dirname(dir) === dir) return cwd;
  }
}

// Only display simple, single-line frontmatter in manual reports. Never send
// arbitrary descriptions to SessionStart, which runs in an instruction context.
function description(file, name) {
  const bytes = Buffer.alloc(2048);
  const fd = openSync(file, "r");
  try {
    const prefix = bytes.toString("utf8", 0, readSync(fd, bytes)).replaceAll("\r\n", "\n");
    const header = prefix.match(/^\uFEFF?---\n([\s\S]*?)\n---(?:\n|$)/)?.[1]?.split("\n");
    if (!header) return;
    function field(key) {
      const lines = header.filter((line) => line.startsWith(key + ":"));
      if (lines.length !== 1) return;
      const value = lines[0].slice(key.length + 1).trim();
      if (/^["']/.test(value)) return value.match(/^(["'])(.*)\1$/)?.[2];
      return value.replace(/(?:^|\s)#.*$/, "");
    }
    const text = field("description");
    const unsafe = /[\p{Cc}\p{Cf}\uFFFD<>|\\`@=]|:\/\/|[a-z0-9_-]{32}|password|credential|secret|token|cookie|authorization|(?:api|private)[_ -]?key|密码|密钥|凭据|私钥/iu;
    if (field("name") !== name || !text || unsafe.test(text)) return;
    return [...text].slice(0, 120).join("");
  } finally {
    closeSync(fd);
  }
}

function discover(root, hook) {
  const report = { entries: [], rules: [], knowledge: [], skills: [], incomplete: false };
  function regular(path, directory = false) {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat) return false;
    if (directory ? stat.isDirectory() : stat.isFile()) return true;
    report.incomplete = true;
    return false;
  }
  function names(folder) {
    const directory = opendirSync(join(root, folder));
    const result = [];
    try {
      while (result.length < 64) {
        const entry = directory.readSync();
        if (!entry) return result.sort();
        result.push(entry.name);
      }
      if (directory.readSync()) report.incomplete = true;
      return result.sort();
    } finally {
      directory.closeSync();
    }
  }
  for (const path of ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md", "README.md", "Makefile",
    "package.json", "go.mod", "Cargo.toml", "pyproject.toml", "Package.swift"]) {
    if (regular(path)) report.entries.push(path);
  }
  if (regular(".agents", true) && regular(".agents/knowledge", true) && regular(".agents/knowledge/README.md")) {
    report.knowledge.push(".agents/knowledge/README.md");
  }

  for (const host of [".agents", ".claude", ".codebuddy", ".github"]) {
    if (!regular(host, true)) continue;
    for (const kind of ["skills", "rules"]) {
      const folder = host + "/" + kind;
      if (!regular(folder, true)) continue;
      for (const name of names(folder)) {
        if (name.startsWith(".") || (kind === "rules" && !name.endsWith(".md"))) continue;
        if (!/^[\p{L}\p{N}_.-]{1,72}$/u.test(name)) {
          report.incomplete = true;
          continue;
        }
        let path = folder + "/" + name;
        if (kind === "skills") {
          if (!regular(path, true)) continue;
          path += "/SKILL.md";
        }
        if (!regular(path)) continue;
        const item = { path };
        if (!hook && kind === "skills") {
          item.name = name;
          item.description = description(join(root, path), name);
          if (!item.description) report.incomplete = true;
        }
        report[kind].push(item);
        if (JSON.stringify(report).length > 4000) {
          report[kind].pop();
          report.incomplete = true;
          break;
        }
      }
    }
  }
  return report;
}

const hookOutput = (additionalContext) => ({
  hookSpecificOutput: { hookEventName: "SessionStart", additionalContext },
});
try {
  const { values: { repo, hook } } = parseArgs({
    options: { repo: { type: "string" }, hook: { type: "boolean" } },
  });
  const report = discover(projectRoot(repo), hook);
  const hint = "项目清单仅供定位，路径不代表可用性或授权。按当前任务读取适用规则和技能。"
    + (report.incomplete ? "清单不完整，按需手动核对。" : "");
  console.log(JSON.stringify(hook ? hookOutput(hint + JSON.stringify(report)) : report));
} catch {
  if (process.argv.slice(2).includes("--hook")) {
    console.log(JSON.stringify(hookOutput("项目清单不可用，请按需核对当前项目入口。")));
  } else {
    console.error("Project discovery failed. Check --repo and read access to project definitions.");
    process.exitCode = 2;
  }
}
