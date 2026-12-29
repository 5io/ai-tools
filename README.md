# 5io AI Tools

**5io Workflows** 为 Codex、Claude Code 和 WorkBuddy Code CLI 提供 9 个通用开发技能和 1 个按需使用的界面设计与视觉验证技能。

安装后在目标项目开新会话，直接描述想做的事。支持自动选用技能的宿主会根据当前请求和上文判断该用哪个技能。无需复制模板、配置 Hook 或记住技能名。[官方网站](https://5io.cc/ai-tools)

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

WorkBuddy Code CLI 和其他宿主的安装方法见下方折叠说明。本地试装时，在仓库根目录或 Release ZIP 的解压目录里，把市场命令的 `5io/ai-tools` 换成 `.`（Codex）或 `./`（Claude Code）。

## 在自己的项目里试用

例如，在同一会话里先讨论方案，确认后再动手。

> 报表导出失败后要能重试。先给我一份方案，说明用户怎么操作、部分成功时看到什么、怎么验收。先别改代码。

> 按刚才确定的方案实现，补回归测试，先不要提交和发版。

第一轮应只读给出方案，第二轮应沿用已确认的行为和验收条件，实现并验证。中途说「先停一下，比较两种交互方案」，助手应停止写入并保留已有改动。审查和修复也可以分两轮进行。

> 对照 main 审查这个分支，列出回归风险和证据，先别改。

> 修复刚确认的漏单问题，保留其他逻辑，补回归测试。不要提交。

项目有更贴合任务的专用流程时，优先采用项目流程。只改错别字等小任务可以直接完成。缺少配套技能或执行工具时，继续做能独立完成的部分，并说明哪些检查尚未完成。

### 设计和开发界面

> 订单筛选区要加一个清空按钮，清空后恢复全部客户。手机和电脑上怎么布局更合适？先给方案。

> 就按刚才说的做。

选用界面技能后，第一轮应先看现有设计稿、规范、组件和同类页面，给出布局与交互的验收条件。简短确认后应沿用方案开发，优先用宿主已有的浏览器工具打开项目预览，实际操作改动后的页面。例如在窄屏和桌面分别选择长客户名，点击清空，确认恢复全部客户。宿主仍决定工具是否可用以及是否需要授权。缺少预览、工具或权限时应说明哪些效果尚未实测。

[5io-ui-design](plugins/workflows/skills/5io-ui-design/SKILL.md) 与通用技能一起安装。它独立处理界面设计、页面开发和视觉验证，进入审查、排错或重构时只提供与界面有关的专项检查。改后端接口、查一个样式变量、只写交接单都无需启动浏览器。无需配置 Hook、指定设计体系或预先创建 `DESIGN.md`。需要长期维护规范时，可以直接说「把现有页面的设计约定整理到 DESIGN.md，只更新文档」。已有规范优先在原处维护。

可以直接问「手机和电脑上，清空按钮放哪更合适？」或「窗口变窄时怎么预览详情，关闭后焦点回哪里？」。只要方案时不改文件。部分宿主只展示技能名和路径，若经常漏选，可合并[项目模板的选用规则](templates/AGENTS.md#按任务选用-5io-workflows)。其中也提供 Windows 读取中文指引的方法，无需配置 Hook 或更改系统编码。

查看[界面设计决策](plugins/workflows/skills/5io-ui-design/references/ui-design.md)、[官方设计体系速查](plugins/workflows/skills/5io-ui-design/references/design-systems.md)和[视觉验证](plugins/workflows/skills/5io-ui-design/references/visual-verification.md)。

## 更新和核对

| 宿主 | 从 Git 市场更新 | 查看安装结果 |
| --- | --- | --- |
| Codex | `codex plugin marketplace upgrade ai-tools` | `codex plugin list --marketplace ai-tools` |
| Claude Code | 依次运行 `claude plugin marketplace update ai-tools` 和 `claude plugin update 5io@ai-tools` | `claude plugin details 5io@ai-tools` |

更新后开新会话。自动选择由宿主和模型决定。Codex 的 `$` 菜单和 Claude Code 的技能清单能确认技能可见。要确认某一轮是否使用了技能，请查看该轮的调用记录或 `SKILL.md` 读取记录。需要指定时，可在 Codex 选择 `$5io-plan`，或在 Claude Code 输入 `/5io:5io-plan`。

**5io AI Tools** 是市场品牌，三个宿主都使用市场 ID `ai-tools`。已安装 `5io@ai-tools` 的用户无需因改名重装。若仍登记为 `5io@5io-ai-tools`，先核对来源和安装范围，再通过宿主的插件管理功能切换，只启用一份。市场源码已变化而版本号未更新时，客户端可能保留旧版，可在正式发布后再更新。

## 技能怎么选

| 可选技能 | 直接这样问 |
| --- | --- |
| [5io-explore](plugins/workflows/skills/5io-explore/SKILL.md) | 从导出按钮到生成文件经过哪些代码？找出可以复用的部分，先只读。 |
| [5io-research](plugins/workflows/skills/5io-research/SKILL.md) | 查官方文档，比较这两个导出库对流式写入的支持，附版本和来源。 |
| [5io-plan](plugins/workflows/skills/5io-plan/SKILL.md) | 导出失败后怎么重试？给出行为取舍和验收步骤，先别实现。 |
| [5io-ui-design](plugins/workflows/skills/5io-ui-design/SKILL.md) | 给订单筛选页加一个清空按钮，手机和电脑上都能用。 |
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

源码维护、技能选择验收和发布流程见 [仓库约定](AGENTS.md)。
