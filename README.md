# 5io AI Tools

**5io Workflows** 帮你把复杂开发任务做清楚：先查现状和外部证据，再定方案、分工、排错、审查和验收。小改动按项目约定直接做和验证。 [官方网站](https://5io.cc/ai-tools)

## 安装并试用

**Codex**

```sh
codex plugin marketplace add 5io/ai-tools
codex plugin add 5io@ai-tools
```

**Claude Code**

```sh
claude plugin marketplace add 5io/ai-tools
claude plugin install 5io@ai-tools
```

在目标项目打开新会话，试一句：

> 请用 5io-plan 为报表导出失败后重试写个方案。先说用户怎么操作、部分成功时会看到什么、怎么验收。等我确认再改代码。

Codex 可用 `$` 菜单选择技能，Claude Code 可输入 `/5io:5io-plan`。本地试装时，在本仓库根目录把市场命令的 `5io/ai-tools` 换成 `.`（Codex）或 `./`（Claude Code）。

## 七个技能

| 技能 | 什么时候用 |
| --- | --- |
| [5io-explore](plugins/workflows/skills/5io-explore/SKILL.md) | 查仓库入口、调用链和可复用代码 |
| [5io-research](plugins/workflows/skills/5io-research/SKILL.md) | 查外部一手资料，比较技术、平台或竞品 |
| [5io-plan](plugins/workflows/skills/5io-plan/SKILL.md) | 写可确认、可验收的方案，复杂交付拆里程碑 |
| [5io-delegate](plugins/workflows/skills/5io-delegate/SKILL.md) | 把实现、验证或独立审查交给另一会话 |
| [5io-bug-fix](plugins/workflows/skills/5io-bug-fix/SKILL.md) | 复现缺陷、定位根因，修复后复跑 |
| [5io-code-review](plugins/workflows/skills/5io-code-review/SKILL.md) | 独立核对 diff 的范围、行为和验收证据 |
| [5io-govern](plugins/workflows/skills/5io-govern/SKILL.md) | 核对里程碑或仓库的文档、验证与遗留工作 |

<details>
<summary>WorkBuddy Code CLI、项目级安装和其他宿主</summary>

**WorkBuddy Code CLI** 可从包含 [市场清单](.codebuddy-plugin/marketplace.json) 的 Git 版本安装整套技能：

```sh
codebuddy plugin marketplace add 5io/ai-tools
codebuddy plugin install 5io@ai-tools
```

更新时运行 `codebuddy plugin marketplace update ai-tools` 和 `codebuddy plugin update 5io@ai-tools`。也可在 `/plugin` 的市场设置中开启自动刷新，再核对已安装版本。桌面端使用下表的技能导入入口。 [市场文档](https://www.codebuddy.cn/docs/cli/plugin-marketplaces)

从 [技能源码](plugins/workflows/skills) 复制完整的 `5io-*` 目录。配套技能保持同级，保留脚本和参考文件。项目级安装与市场安装任选一种，避免重复加载。

| 宿主 | 入口 |
| --- | --- |
| [Codex](https://learn.chatgpt.com/docs/build-skills) | `.agents/skills/`。市场安装和项目级发现均已在隔离配置实测 |
| [Claude Code](https://code.claude.com/docs/en/skills) | `.claude/skills/`。市场安装和技能发现已实测 |
| [VS Code GitHub Copilot](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference) | `.github/skills/` |
| [Gemini CLI](https://geminicli.com/docs/cli/skills/) | `.agents/skills/` 或 `.gemini/skills/`，信任项目后用 `/skills list` |
| [OpenCode](https://opencode.ai/docs/skills) | `.opencode/skills/` 或 `.agents/skills/` |
| [Antigravity](https://antigravity.google/docs/skills?authuser=108) | `.agents/skills/` |
| [Kimi Code CLI](https://moonshotai.github.io/kimi-code/en/customization/skills) | Git 根目录的 `.agents/skills/` 或 `.kimi-code/skills/`，用 `/skill:5io-plan` 调用 |
| [Grok Build](https://docs.grok.com/build/agents-window/skills) | Agents Window 用 `.agents/skills/`。按[官方说明](https://docs.grok.com/build/features/skills-plugins-marketplaces)，终端可读取 Claude Code 已注册的市场，也支持 `.grok/skills/`；此入口尚未实装 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/skills.md) | 启用文件系统技能提供器后用 `.dsh/skills/` 或 `.agents/skills/` |
| [WorkBuddy Code CLI](https://www.workbuddy.ai/docs/zh/cli/skills) | 市场安装，或 `.codebuddy/skills/`，用 `/skills` 查看。Git 市场安装和更新已在隔离 CLI 实测 |
| [WorkBuddy 桌面](https://www.workbuddy.ai/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Skills) | 从「添加技能 → 上传技能」导入完整技能 [ZIP](https://open.workbuddy.cn/docs/skill)，保留 `5io-plan/SKILL.md` 这样的目录结构 |

除标明实测的宿主外，下列项目目录与桌面导入入口依据官方文档。WorkBuddy 桌面的技能 ZIP 和 Code CLI 的项目目录是各自的安装方式。导入 ZIP 后，跨技能引用仍需在客户端核验。运行包内脚本需要 Node.js 24 和执行权限，范围检查还需要 Git。

</details>

## 模板与维护

按需复制 [项目约定](templates/AGENTS.md)、[里程碑方案](templates/里程碑方案.md)、[审查范围 JSON](templates/审查范围.json) 或 [个人偏好](templates/个人偏好.md) 到你自己的工作环境。里程碑的逐项进度和证据可用 [任务 JSON](plugins/workflows/skills/5io-plan/SKILL.md#可交接的里程碑任务文件) 交接。

源码维护、验证和发布见 [仓库约定](AGENTS.md)。
