# 5io AI Tools

**5io Workflows** 提供可单独使用的开发技能。直接说你要查清什么、决定什么或验收什么，助手可按任务选用合适的技能。小改动按项目约定直接做并验证。 [官方网站](https://5io.cc/ai-tools)

## 安装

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

**5io AI Tools** 是市场品牌。Codex、Claude Code 和 WorkBuddy Code CLI 都用市场 ID `ai-tools`。已安装 `5io@ai-tools` 的用户无需因改名重装。

若曾添加 `5io-ai-tools`，请同时检查市场和已安装插件。刷新市场后，插件仍可能登记为 `5io@5io-ai-tools`。先核对来源和安装范围，再通过宿主的插件管理功能切换。用 `claude plugin list` 或 `codebuddy plugin list` 确认只启用一份 `5io@ai-tools`。

本地试装时，在本仓库根目录把市场命令的 `5io/ai-tools` 换成 `.`（Codex）或 `./`（Claude Code）。

## 在自己的项目里试用

想让助手按项目约定选用技能并说明用途，只需将[模板末尾的「按任务选用 5io Workflows」](templates/AGENTS.md#按任务选用-5io-workflows)合并到现有的 `AGENTS.md`，保留原有规则。宿主使用其他项目指令文件时，把这一节放到它实际读取的位置。安装插件不会自动改写你的项目。

在目标项目开新会话，把下面的例子换成项目里的真实功能，无需点名技能。

> 报表导出失败后要能重试。先给我一份方案，说明用户怎么操作、部分成功时看到什么、怎么验收。先别改代码。

1. **检查技能是否可见**。在 Codex 的 `$` 菜单里查找 `5io-plan`，或在终端运行 `claude plugin details 5io@ai-tools` 查看 Claude Code 的技能清单。能找到技能只说明宿主发现了它。
2. **核对本次选用情况**。若助手选用了方案技能，应简短说明「我用 `5io-plan` 梳理重试规则和验收步骤」，交付时给出操作、预期结果和未验项。宿主提供调用记录时，可对照记录确认。仅凭回答像一份方案，无法判断是否调用过技能。

自动匹配取决于宿主、可用技能和当前任务，项目约定也不保证每次命中。需要指定时，可在 Codex 的 `$` 菜单中选择，或在 Claude Code 输入 `/5io:5io-plan`。

## 技能怎么选

| 可选技能 | 直接这样问 |
| --- | --- |
| [5io-explore](plugins/workflows/skills/5io-explore/SKILL.md) | 从导出按钮到生成文件经过哪些代码？找出可以复用的部分，先只读。 |
| [5io-research](plugins/workflows/skills/5io-research/SKILL.md) | 查官方文档，比较这两个导出库对流式写入的支持，附版本和来源。 |
| [5io-plan](plugins/workflows/skills/5io-plan/SKILL.md) | 导出失败后怎么重试？给出行为取舍和验收步骤，先别实现。 |
| [5io-delegate](plugins/workflows/skills/5io-delegate/SKILL.md) | 我要让另一个会话接手导出功能，帮我写清范围、基线和验证方法。 |
| [5io-bug-fix](plugins/workflows/skills/5io-bug-fix/SKILL.md) | 导出总是少一行，帮我复现、定位原因，修好后用原样例复测。 |
| [5io-refactor](plugins/workflows/skills/5io-refactor/SKILL.md) | 把导出模块拆清楚，保持现有接口和结果，再用同一批样本对比。 |
| [5io-code-review](plugins/workflows/skills/5io-code-review/SKILL.md) | 只审查这次未提交的导出改动，有哪些回归风险和漏测？给出具体位置。 |
| [5io-govern](plugins/workflows/skills/5io-govern/SKILL.md) | 只读盘点整个项目，哪些文档已过时、哪些里程碑还缺验收证据？ |

跨模块任务可以从探索或调研开始，明确方案与验收，再按需交接。实施时按任务选择排错、等价重构或常规开发，完成后按风险审查和验证，阶段结束时再盘点遗留问题。只改帮助页错别字之类的小改，直接改完跑相关检查即可。

等价重构及按风险分层验证的做法参考 [oil-dev-skills](https://github.com/oil-oil/oil-dev-skills)。

<details>
<summary>WorkBuddy Code CLI、项目级安装和其他宿主</summary>

**WorkBuddy Code CLI** 可从包含 [市场清单](.codebuddy-plugin/marketplace.json) 的 Git 版本安装整套技能。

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

除标明实测的宿主外，上表中的项目目录与桌面导入入口依据官方文档。WorkBuddy 桌面的技能 ZIP 和 Code CLI 的项目目录是各自的安装方式。导入 ZIP 后，跨技能引用仍需在客户端核验。运行包内脚本需要 Node.js 24 和执行权限，范围检查还需要 Git。

</details>

## 模板与维护

按需复制 [项目约定](templates/AGENTS.md)、[里程碑方案](templates/里程碑方案.md)、[审查范围 JSON](templates/审查范围.json) 或 [个人偏好](templates/个人偏好.md) 到你自己的工作环境。里程碑的逐项进度和证据可用 [任务 JSON](plugins/workflows/skills/5io-plan/SKILL.md#可交接的里程碑任务文件) 交接。

源码维护、验证和发布见 [仓库约定](AGENTS.md)。
