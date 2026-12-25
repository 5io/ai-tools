# 5io AI Tools

**5io Workflows** 提供 9 个可单独使用的开发技能。安装后直接描述目标，支持自动选用技能的宿主会按任务判断用哪个流程。小改动按项目约定直接做并验证。 [官方网站](https://5io.cc/ai-tools)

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

Claude Code 用户更新时，依次运行 `claude plugin marketplace update ai-tools`、`claude plugin update 5io@ai-tools`，再用 `claude plugin details 5io@ai-tools` 核对版本和技能清单。若市场已有新技能但插件版本号尚未变化，客户端可能保留旧版技能，待新版本发布后再更新。

## 在自己的项目里试用

**安装后在目标项目开新会话即可。** 无需复制模板、启用 Hook 或点名技能。安装不会改写项目。可以把下面的例子换成项目里的真实功能。

> 报表导出失败后要能重试。先给我一份方案，说明用户怎么操作、部分成功时看到什么、怎么验收。先别改代码。

这一轮应只读给出方案。确认方案后，可以在同一会话继续。

> 按刚才确定的方案实现，补回归测试，先不要提交和发版。

助手应沿用前面的决定和限制，进行实现和验证。项目有更贴合任务的专用流程时，优先采用项目流程。没有配套技能或执行工具时，可以继续独立完成的部分，未验项会单列。

自动选择由宿主和模型决定。若效果不符合预期，在 Codex 的 `$` 菜单或 `claude plugin details 5io@ai-tools` 中先核对已安装技能，再看本轮的技能调用或入口读取记录。需要指定时，可在 Codex 选择 `$5io-plan`，或在 Claude Code 输入 `/5io:5io-plan`。

## 技能怎么选

| 可选技能 | 直接这样问 |
| --- | --- |
| [5io-explore](plugins/workflows/skills/5io-explore/SKILL.md) | 从导出按钮到生成文件经过哪些代码？找出可以复用的部分，先只读。 |
| [5io-research](plugins/workflows/skills/5io-research/SKILL.md) | 查官方文档，比较这两个导出库对流式写入的支持，附版本和来源。 |
| [5io-plan](plugins/workflows/skills/5io-plan/SKILL.md) | 导出失败后怎么重试？给出行为取舍和验收步骤，先别实现。 |
| [5io-implement](plugins/workflows/skills/5io-implement/SKILL.md) | 按确认的规则实现批量重试，保留失败项，补上测试。 |
| [5io-delegate](plugins/workflows/skills/5io-delegate/SKILL.md) | 我要让另一个会话接手导出功能，帮我写清范围、基线和验证方法。 |
| [5io-bug-fix](plugins/workflows/skills/5io-bug-fix/SKILL.md) | 导出总是少一行，帮我复现、定位原因，修好后用原样例复测。 |
| [5io-refactor](plugins/workflows/skills/5io-refactor/SKILL.md) | 把导出模块拆清楚，保持现有接口和结果，再用同一批样本对比。 |
| [5io-code-review](plugins/workflows/skills/5io-code-review/SKILL.md) | 只审查这次未提交的导出改动，有哪些回归风险和漏测？给出具体位置。 |
| [5io-govern](plugins/workflows/skills/5io-govern/SKILL.md) | 整体 review 一下 main 的代码和文档，按影响列出优化点，先不要改。 |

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

## 可选的项目适配

希望团队明确约定选择方式时，可合并[模板末尾的简短指引](templates/AGENTS.md#按任务选用-5io-workflows)到宿主读取的项目指令中，保留已有规则。项目已有较多专用技能和规则时，可以用[项目能力发现脚本和可选的 SessionStart 示例](templates/project-discovery/README.md)列出入口。脚本只读，清单不代表工具已连接或用户已授权。

需要盘点指导材料时，从使用方项目根目录运行 `node <5io-govern目录>/scripts/check-guidance.mjs`。[检查脚本](plugins/workflows/skills/5io-govern/scripts/check-guidance.mjs) 核对常见的技能元数据、行内相对链接和标题锚点。已有知识索引中的遗漏或重复会给出提示。传入 `--changes <项目内变更清单.json>` 可根据范围检查结果列出需复核的材料，文件变动本身不能证明指导内容过期。

## 模板与维护

按需复制 [项目约定](templates/AGENTS.md)、[里程碑方案](templates/里程碑方案.md)、[审查范围 JSON](templates/审查范围.json) 或 [个人偏好](templates/个人偏好.md) 到你自己的工作环境。里程碑的逐项进度和证据可用 [任务 JSON](plugins/workflows/skills/5io-plan/SKILL.md#可交接的里程碑任务文件) 交接。

源码维护、验证和发布见 [仓库约定](AGENTS.md)。[技能选择验收](tests/routing/README.md)区分安装发现、选择判断与宿主实际行为。
