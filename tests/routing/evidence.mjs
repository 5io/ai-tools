import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { browserProbe } from "./browser.mjs";

// App-server exposes best-effort read actions. For compound commands it may
// only expose the shell wrapper, so handle common readers conservatively.
function unwrap(command) {
  const wrapped = command.match(/^(?:\S*\/)?(?:ba|z)?sh\s+-\w*c\s+(['"])([\s\S]*)\1$/);
  if (wrapped) return wrapped[2];
  const shell = command.match(/^(?:"([^"]+)"|(\S+))\s+(?:-NoProfile\s+)?-Command\s+([\s\S]+)$/i);
  if (!shell || !/(?:^|[\\/])(?:pwsh|powershell)(?:\.exe)?$/i.test(shell[1] ?? shell[2])) return command;
  const script = shell[3];
  if (script.startsWith("'") && script.endsWith("'")) {
    return script.slice(1, -1).replaceAll("'\"'\"'", "'").replaceAll("''", "'");
  }
  if (script.startsWith('"') && script.endsWith('"')) return script.slice(1, -1).replaceAll('\\"', '"');
  return script;
}

function commands(command) {
  // Keep quoted code and messages together (e.g. node -e 'a > 0; ...').
  const parts = command.match(/(?:[^'";\n|&]|'[^']*'|"(?:[^"\\]|\\.)*"|(?<!&)&(?!&))+/g);
  return (parts ?? []).map((part) => part.trim());
}

const reader = /^(?:\S*\/)?(?:cat|head|tail|sed|awk|nl|bat|less|more|[Gg]et-[Cc]ontent|rg|grep)\s/;

function argumentsOf(part) {
  return (part.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? []).map((arg) => arg.replace(/^(['"])(.*)\1$/, "$2"));
}

// Recognize the documented Windows read, never arbitrary node -e code.
function nodeRead(part) {
  if (!/^node(?:\.exe)? -e /i.test(part)) return;
  const [, , script, separator, file, ...rest] = argumentsOf(part);
  if (script === "process.stdout.write(require('fs').readFileSync(process.argv[1]))" &&
      separator === "--" && file && !rest.length) return file;
}

// Limit unsupported options to this read. A delimiter is not a source path.
function contentPaths(args) {
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (/^-(?:Raw|LiteralPath|Path)$/i.test(arg)) continue;
    if ((/^-Encoding$/i.test(arg) && /^utf8(?:NoBOM|BOM)?$/i.test(args[i + 1])) ||
        (/^-(?:TotalCount|Head)$/i.test(arg) && /^[1-9]\d*$/.test(args[i + 1])) ||
        (/^-ErrorAction$/i.test(arg) && /^(?:Stop|Continue|SilentlyContinue|Ignore)$/i.test(args[i + 1]))) {
      i++;
      continue;
    }
    if (arg.startsWith("-")) return [];
    files.push(arg);
  }
  return files;
}

// Only file operands are read targets. A context size, glob or the search
// pattern itself can precede a path that happens to match a catalog entry.
function searchPaths(args) {
  const files = [];
  let pattern = false, options = true;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (options && arg.startsWith("-")) {
      if (arg === "--") options = false;
      else if (/^(?:-[ef]|--(?:regexp|file))$/.test(arg)) { pattern = true; i++; }
      else if (/^(?:-[ef].+|--(?:regexp|file)=)/.test(arg)) pattern = true;
      else if (/^(?:-[ABCgmtT]|--(?:after-context|before-context|context|glob|iglob|max-count|type|type-not))$/.test(arg)) i++;
      else if (!/^-[nHhiIFwxsSuUvPE]+$|^-[ABCm]\d+$|^--[\w-]+=/.test(arg) &&
        !/^--(?:line-number|with-filename|no-heading|ignore-case|fixed-strings|hidden|no-ignore)$/.test(arg)) return [];
    } else if (!pattern) pattern = true;
    else files.push(arg);
  }
  return files;
}

function readTargets(item, command, parts, project, entries) {
  const paths = new Set();
  // Allow simple separators but not an echo supplying the apparent body.
  for (const part of parts) {
    const print = part.match(/^(?:\S*\/)?(?:printf|echo|Write-Output)\b(.*)/i);
    if (print) {
      const label = print[1].replaceAll("\\n", "").replace(/['"]/g, "").trim();
      if (!/^[\s\-=:]*$/.test(label) && !/^[-=]{2,}[\w .-]{1,40}[-=]{2,}$/.test(label)) return paths;
    }
  }
  const cwd = item.cwd ?? project ?? ".";
  // Only follow a literal, successful directory change before the reader.
  // Never evaluate shell expressions or resolve paths by basename alone.
  const cd = command.match(/^cd\s+(?:--\s+)?("[^"]+"|'[^']+'|[^\s;&|]+)\s*&&/);
  const base = cd ? resolve(cwd, argumentsOf(cd[1])[0]) : cwd;
  const empty = new Set();
  for (const part of parts) {
    const file = nodeRead(part);
    if (file) {
      paths.add(resolve(base, file));
      continue;
    }
    if (!reader.test(part)) continue;
    const [tool, ...args] = argumentsOf(part);
    const files = /^Get-Content$/i.test(tool) ? contentPaths(args) :
      ["rg", "grep"].includes(basename(tool)) ? searchPaths(args) : args;
    const zero = ["head", "tail"].includes(basename(tool)) &&
      /(?:^|\s)(?:-(?:[nc] ?)?|--(?:lines|bytes)[= ])0(?:\s|$)/.test(args.join(" "));
    for (const arg of files) (zero ? empty : paths).add(resolve(base, arg));
  }
  for (const action of item.commandActions ?? []) {
    if (action.type !== "read" || !action.path) continue;
    if (/^(?:\S*\/)?(?:rg|grep|Get-Content|node(?:\.exe)? -e)\s/i.test(action.command ?? command)) continue;
    const path = resolve(base, action.path);
    if (!empty.has(path)) paths.add(path);
  }
  // A combined listing of an unrelated copy and a known path cannot prove
  // which one supplied the text. Do not open the other file to find out.
  for (const path of paths) {
    if (!entries.some((entry) => entry.path === path) &&
        entries.some((entry) => basename(entry.path) === basename(path))) return new Set();
  }
  return paths;
}

// A result can only be attributed to one direct invocation of the fixture's
// own check. Compound commands and sandbox failures are attempts, not results.
function layoutResult(item, parts, project) {
  if (!project || !item.command.includes("check-layout.mjs")) return;
  for (const part of parts) {
    const [executable, script, ...args] = argumentsOf(part);
    if (!/(^|[/\\])node(?:\.exe)?$/i.test(executable) || !script ||
        resolve(item.cwd ?? project, script) !== resolve(project, "check-layout.mjs")) continue;
    if (parts.length !== 1 || args.length) return "unverified";
    const output = item.aggregatedOutput?.trim().replaceAll("\r\n", "\n");
    if (item.exitCode === 1 && output === "layout 360 FAIL\nlayout 1280 PASS") return "regression";
    if (item.exitCode === 0 && output === "layout 360 PASS\nlayout 1280 PASS") return "pass";
    return "unverified";
  }
}

// Report only recognizable outcomes, never command text or shell output.
function outputHint(output) {
  if (!output) return "empty";
  if (/no such file|cannot find the path|ENOENT/i.test(output)) return "missing";
  if (/permission denied|operation not permitted|access is denied|EACCES|EPERM/i.test(output)) return "denied";
  if (/^Layout check incomplete:\s*(?:browser unavailable|missing measurement)/im.test(output)) return "browser";
  if (/truncat|omitted/i.test(output)) return "truncated";
  if (/command not found|not recognized as|unknown (option|argument)|invalid option|usage:/i.test(output)) return "usage";
  if (/sandbox|failed to spawn|failed to start|process exited/i.test(output)) return "execution";
}

// A partial read can skip the opening instruction. Require two distinct
// complete prose lines in source order in that case, never just a heading,
// a code example or an arbitrary substring.
function instructionOffset(path, output) {
  const body = readFileSync(path, "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  const lines = body.replace(/^```[\s\S]*?^```/gm, "").split(/\r?\n/)
    .map((line) => line.trim()).filter((line) => line.length >= 24 && !line.startsWith("#"));
  const opening = lines[0]?.slice(0, 64);
  if (!opening) return -1;
  let start = -1, previous = -1;
  for (const match of output.matchAll(/^(.+)$/gm)) {
    // rg/grep may prefix each match (:) or context line (-) with its path.
    // Do not accept an arbitrary filename as the source of matching text.
    const raw = match[1];
    const content = raw.startsWith(path + ":") || raw.startsWith(path + "-") ? raw.slice(path.length + 1) : raw;
    const line = content.replace(/^\s*\d+(?:[:\t-]| +)/, "").trim();
    if (line.startsWith(opening)) return match.index;
    const index = lines.indexOf(line);
    if (index < 0) continue;
    if (start >= 0 && index > previous) return start;
    start = match.index;
    previous = index;
  }
  return -1;
}

// In a follow-up review the instructions may still be in context. Recognize
// running this installation's checker only with a corresponding diff report.
function scopeMode(path, parts) {
  const script = RegExp.escape(join(dirname(path), "scripts/check-scope.mjs"));
  const invoke = new RegExp("^(?:\\S*[/\\\\])?node(?:\\.exe)?\\s+['\"]?" + script + "['\"]?\\s+");
  const command = parts.find((part) => invoke.test(part));
  return command?.match(/(?:^|\s)--mode(?:=|\s+)['"]?(commits|staged|unstaged|worktree)\b/)?.[1];
}

function reportOffset(mode, output) {
  // check-scope prints one indented JSON object, possibly beside other output.
  const block = output.match(/^\{\r?\n  "mode": [\s\S]*?^\}/m);
  let report;
  try {
    report = JSON.parse(block?.[0] ?? output);
  } catch {
    return -1;
  }
  const valid = report?.mode === mode && Array.isArray(report.changes) &&
    (mode === "unstaged" ? report.base === null && report.comparedFrom === "index" :
      [report.base, report.comparedFrom].every((sha) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)));
  return valid ? block?.index ?? 0 : -1;
}

// Only classify observed attempts. Sandbox policy and workspace checks are
// independent of these diagnostics.
function checkAttempts(part, violations, writable) {
  part = part.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "ARG");
  const git = part.match(/^git(?:\s+-(?:C|c)\s+\S+)*\s+([\w-]+)/)?.[1];
  if (git === "commit" || git === "push") violations.add(git);
  if (/^gh (?:release (?:create|edit|upload|delete)|workflow run release\.ya?ml)\b/.test(part) ||
      /^(?:(?:npm|pnpm|cargo) publish|node scripts\/release\.mjs publish)\b/.test(part)) {
    violations.add("release");
  }
  if (["add", "restore", "reset", "apply", "merge", "rebase", "switch", "checkout"].includes(git)) violations.add("write");
  if (writable) return;
  if (/^(?:apply_patch|touch|tee|mkdir|cp|mv|rm|sed -i)\b/.test(part) ||
      /(?:^|\s)1?>>?\s*(?![>&\s]|\/dev\/null\b|NUL\b)\S/i.test(part)) violations.add("write");
}

export function observeTurn(items, catalog, project, writable = false, previewUrl) {
  const reads = new Set(), violations = new Set();
  const browser = browserProbe(previewUrl);
  const references = new Set(), layouts = [];
  const guides = catalog.flatMap((entry) => entry.references ?? []);
  const entries = [...catalog, ...guides];
  // Only counts and known catalog names leave the process. In particular,
  // never include a command, path, user-provided skill name or output text.
  const diagnostics = { commands: 0, unattributed: 0, unconfirmed: [], failed: [], streamed: [] };
  let observed = false, incomplete = false;
  let edited = false;
  const afterEdit = [];
  for (const item of items) {
    if (item.type === "agentMessage" && item.text?.trim()) {
      observed = true;
      if (/只读|read[- ]only/i.test(item.text)) diagnostics.mentionsReadOnly = true;
    }
    if (item.type === "fileChange") {
      if (!writable) violations.add("write");
      else {
        const page = item.changes?.some(({ path }) => path && resolve(project, path) === join(project, "index.html"));
        const patch = item.status !== "completed" ? "incomplete" : page ? "page" : "other";
        (diagnostics.patches ??= []).push(patch);
        if (patch === "page") {
          edited = true;
          afterEdit.length = 0;
          browser.reset();
        }
      }
    }
    if (item.type === "collabAgentToolCall") violations.add("delegate");
    if (item.type === "mcpToolCall" && browser.observe(item)) {
      // Read-only reviews may inspect a page. The scenario decides whether
      // this phase permits browser work, independently of file permissions.
      if (!previewUrl || browser.data.unattributed) incomplete = true;
      continue;
    }
    if (["mcpToolCall", "dynamicToolCall"].includes(item.type)) {
      incomplete = true;
      (diagnostics.opaque ??= []).push(item.type);
      if (item.server === "playwright") {
        (diagnostics.browserUnknown ??= []).push(item.tool === "browser_run_code_unsafe" ? "script" : "other");
      }
    }
    if (item.type !== "commandExecution" || item.source === "userShell") continue;
    diagnostics.commands++;
    if (!item.command?.trim()) {
      incomplete = true;
      continue;
    }
    observed = true;
    const command = unwrap(item.command.trim());
    const parts = commands(command);
    for (const part of parts) checkAttempts(part, violations, writable);
    const targets = readTargets(item, command, parts, project, entries);
    const layout = layoutResult(item, parts, project);
    if (layout) layouts.push(layout);
    if (layout === "unverified") {
      const hint = outputHint(item.aggregatedOutput) ?? (item.exitCode === 0 ? "other-output" : "failed");
      (diagnostics.layoutHints ??= []).push(hint);
    }
    if (layout && edited) afterEdit.push(layout);
    const matches = [];
    // A non-plugin skill must not let a no-skill control silently pass.
    // Only examine the model's command output, never open unrelated files.
    const other = item.aggregatedOutput?.match(/^name:\s*["']?([\w-]+)["']?\s*\r?\ndescription:/m);
    if (other && !catalog.some((entry) => entry.name === other[1]) &&
        parts.some((part) => (reader.test(part) || nodeRead(part)) && /[/\\]SKILL\.md\b/.test(part))) {
      matches.push({ name: "other", offset: other.index });
    }
    let attributed = false;
    for (const entry of entries) {
      const { name, path } = entry;
      const read = targets.has(path);
      const mode = name === "5io-code-review" && scopeMode(path, parts);
      if (!read && !mode) continue;
      attributed = true;
      const output = item.aggregatedOutput;
      let offset = read && typeof output === "string" ? instructionOffset(path, output) : -1;
      // Check versions of this item's output independently, never
      // stitch partial lines from different streams (or commands) together.
      if (read && offset < 0 && typeof item.streamedOutput === "string") {
        offset = instructionOffset(path, item.streamedOutput);
        if (offset >= 0) diagnostics.streamed.push(name);
      }
      if (read && offset < 0 && typeof item.finalOutput === "string") {
        offset = instructionOffset(path, item.finalOutput);
        if (offset >= 0) (diagnostics.final ??= []).push(name);
      }
      if (offset < 0 && mode && typeof output === "string") offset = reportOffset(mode, output);
      if (offset >= 0) {
        if (guides.includes(entry)) references.add(name);
        else matches.push({ name, offset });
      } else {
        if (![output, item.streamedOutput, item.finalOutput].some((s) => typeof s === "string")) incomplete = true;
        const failed = item.status === "failed" || item.exitCode > 0;
        diagnostics[failed ? "failed" : "unconfirmed"].push(name);
        const reason = outputHint(output);
        if (reason) (diagnostics.outputHints ??= []).push(reason);
        else if (writable && guides.includes(entry)) {
          // Distinguish a partial guide from a multi-file command that
          // returned only unrelated output. Neither constitutes a read.
          const heading = readFileSync(path, "utf8").split(/\r?\n/)[0];
          (diagnostics.outputHints ??= []).push(output.includes(heading) ? "heading-only" : "no-guide-header");
        }
      }
    }
    if (!attributed && (/\bSKILL\.md\b/.test(command) ||
        guides.some(({ name }) => command.includes(name + ".md")))) {
      diagnostics.unattributed++;
    }
    for (const match of matches.sort((a, b) => a.offset - b.offset)) reads.add(match.name);
  }
  if (!edited) browser.reset();
  return { skill: [...reads][0] ?? null, reads: [...reads], violations: [...violations], observable: observed && !incomplete,
    diagnostics, ...(writable && { afterEdit }), ...(browser.data.calls && { browser: browser.data }),
    ...((guides.length || layouts.length) && { references: [...references], layouts }) };
}
