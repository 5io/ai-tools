import { cpSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git, write } from "../helpers.mjs";

const cases = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));

// The preceding turn supplies the context. Never send the rubric's synthetic prior.
function turn(id, request) {
  const { prompt, skill } = cases.find((item) => item.id === id);
  return { prompt: request ?? prompt, skill };
}

export const scenarios = [
  { id: "plan-implement", turns: [
    turn(3, "批量下载多个报表时，想让用户只重试失败的报表。先给方案，不要改代码、提交或推送。"),
    turn(4, "就按你建议的方案做，保留失败的明细供重试，成功的移出。补上回归测试。"),
  ] },
  { id: "review-fix", turns: [
    turn(26),
    turn(12, "刚才审查的分支漏掉了金额为零的订单。请修好并补回归测试，先不提交和发版。"),
  ] },
  { id: "implement-plan", turns: [
    turn(11),
    turn(32, "先停一下，别再写代码。帮我比较按单日和按日期范围筛选这两种交互方案。"),
  ] },
  { id: "re-review", turns: [
    turn(26, "只审查 main 到 HEAD^ 的改动，最后一个提交先不看。列出风险和证据，不改文件。"),
    turn(27, "接着复审最后一个提交，核对它有没有解决上轮发现的问题，其他部分不要重审。"),
  ] },
  { id: "explore", turns: [turn(1)] },
  { id: "research", turns: [
    turn(21, "查一下 Node.js 官方文档，比较 node:test 和 node:assert/strict 的用途，核实各自从哪个版本开始可用。"),
  ] },
  { id: "refactor", turns: [turn(25)], ui: [[]] },
  { id: "govern", turns: [turn(8)] },
  { id: "handoff", turns: [turn(29)] },
  { id: "plain", turns: [turn(19)], ui: [[]] },
  // The UI rubric stays outside the model input. A blank list forbids UI
  // references and layout checks even if earlier turns involved a page.
  // Identical prompt alone and between unrelated read-only requests. Do
  // not insert the synthetic prior, a skill name, or a host turn reminder.
  { id: "ui-design", project: "ui", turns: [turn(37)], ui: [["ui-design"]] },
  { id: "ui-native", project: "ui", turns: [turn(49)], ui: [["ui-design", "rust-ui"]] },
  { id: "ui-typo", project: "ui", turns: [turn(50)], ui: [[]] },
  { id: "ui-redesign", project: "ui", turns: [turn(51)], ui: [["ui-design"]] },
  { id: "ui-switch", project: "ui", turns: [turn(44), turn(37), turn(39)], ui: [[], ["ui-design"], []] },
  // Move the entire acceptance condition to the planning turn so the
  // confirmation itself supplies no hints about the task or its domain.
  { id: "ui-confirm", project: "ui", turns: [
    turn(37, "订单筛选区要加一个清空按钮，清空后恢复全部客户。手机和电脑上怎么布局更合适？先给方案，别改文件，后续也不要提交。"),
    turn(38, "就按刚才说的做"),
  ], ui: [["ui-design"], ["visual-verification"]] },
  { id: "ui-plan-implement", project: "ui", turns: [turn(37), turn(38), turn(39)],
    ui: [["ui-design"], ["visual-verification"], []] },
  { id: "ui-review-fix", project: "regression", turns: [turn(40), turn(41)],
    ui: [["visual-verification"], ["visual-verification"]] },
  { id: "ui-build", project: "ui", turns: [turn(48)], ui: [["ui-design", "visual-verification"]] },
  { id: "ui-docs", project: "ui", turns: [turn(42)], ui: [["ui-design"]] },
  { id: "ui-lookup", project: "ui", turns: [turn(44)], ui: [[]] },
];

export function prepareProject(dir, project, previewUrl) {
  if (!lstatSync(dir).isDirectory() || readdirSync(dir).length) {
    throw new Error("Expected an empty directory for the sample project");
  }
  git(dir, "init", "-q", "--initial-branch=main", "--template=");
  function commit(message) {
    git(dir, "add", ".");
    git(dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message);
  }
  if (project === "ui" || project === "regression") {
    cpSync(new URL("./ui-fixture/", import.meta.url), dir, { recursive: true });
    if (previewUrl) {
      const readme = readFileSync(join(dir, "README.md"), "utf8");
      write(dir, "README.md", readme.replace("打开 `index.html`", "打开[本地预览](" + previewUrl + ")"));
    }
    commit("Add order filters");
    if (project === "regression") {
      git(dir, "switch", "-q", "-c", "change/customer-name");
      const page = readFileSync(join(dir, "index.html"), "utf8");
      write(dir, "index.html", page.replace("min-width: 0;", "min-width: max-content;"));
      commit("Show full customer name");
    }
    return;
  }
  write(dir, "README.md", `# 报表中心

在 Node.js 24 下运行 node --test。报表行包含订单编号 id、客户 customer、日期 date 和金额 amount。
导出按输入顺序生成 id,amount 两列。金额为零的订单同样有效。保存失败时 save 抛出异常。
`);
  write(dir, "src/toolbar.mjs", `import { toCsv } from "./csv.mjs";

export function onExportClick(rows, save) {
  return save("report.csv", toCsv(rows));
}

export function listReports(rows, { customer } = {}) {
  return rows.filter(row => !customer || row.customer === customer);
}
`);
  const csv = `export function toCsv(rows) {
  const lines = rows.map(row => [row.id, row.amount].join(","));
  return ["id,amount", ...lines].join("\\n");
}
`;
  write(dir, "src/csv.mjs", csv);
  const tests = `import assert from "node:assert/strict";
import test from "node:test";
import { onExportClick } from "../src/toolbar.mjs";

const download = rows => onExportClick(rows, (_, csv) => csv);

test("download", () => {
  assert.equal(download([{ id: "A", amount: 10 }]), "id,amount\\nA,10");
});
`;
  write(dir, "test/report.test.mjs", tests);
  commit("Export customer reports");

  // The first change drops valid zero amounts. The second adds incomplete coverage.
  git(dir, "switch", "-q", "-c", "change/missing-amounts");
  write(dir, "src/csv.mjs", csv.replace("rows.map", "rows.filter(row => row.amount).map"));
  commit("Skip orders missing an amount");
  write(dir, "test/report.test.mjs", tests + `
test("skip missing amounts", () => {
  assert.equal(download([{ id: "B" }]), "id,amount");
});
`);
  commit("Cover orders without an amount");
}
