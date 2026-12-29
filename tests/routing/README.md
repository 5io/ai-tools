# 技能选择验收

从完整源码仓库根目录执行。Release ZIP 仅供安装，包内的 `AGENTS.md` 链接到对应版本的源码。先测只安装插件的体验，项目指令和 Hook 单独对照。每轮记录宿主、版本、模型、插件快照和环境限制。下列测试都不需要修改日常客户端或发布插件。

## 自动检查与隔离试装

```sh
node scripts/check-marketplace.mjs
node --test tests/workflows.test.mjs
node tests/routing/hosts.mjs
```

前两条检查包内容、隐式调用设置、用例覆盖、评分逻辑和工具行为。测试中的模拟记录只验证评分器。

第三条用临时用户目录、本地市场和空目标目录，分别试装 Codex 和 Claude Code。核对 Codex 的模型输入或 Claude Code 的插件清单是否包含全部技能，并检查目标目录保持为空。可在命令末尾加 `codex` 或 `claude` 单测一个宿主。CLI 缺失显示 SKIP，没有成功实测的宿主时返回失败。脚本不传递登录配置，不调用模型。这一步只验证安装和发现。

发布前另运行 `node tests/routing/hosts.mjs --upgrade <上次发布标签> <候选提交 SHA>`。两个版本必须都存在于本地 Git 历史中，候选版必须包含递增的新版本号。脚本将测试市场地址映射到同一临时 Git 仓库，先安装标签版本，再推进到候选提交并调用宿主的更新命令。两次都检查插件已启用、版本与技能清单一致。默认要求两个 CLI 全部通过，缺少任何一个会失败。

## 盲测选择

```sh
node tests/routing/eval.mjs prompts
node tests/routing/eval.mjs catalog names
node tests/routing/eval.mjs catalog metadata
```

把第一条的请求和第二条的名称清单交给一个看不到本仓的独立会话。再开一个会话，把名称清单换成第三条的名称和描述。也可从实际宿主提取相同字段。只提供用例的 `prior` 和 `prompt`，不提供[答案和场景标记](cases.json)。要求独立判断每轮最合适的一个主技能、是否应编辑，允许不选技能。按下方格式分别用 `blind` 评分。此结果衡量可辨识性，不统计为宿主实际调用。

## Codex 真实调用回归

以下命令只供维护者验收。日常使用只需安装插件。普通测试和发布流程不会启动模型。真实回归会用当前 Codex 登录调用模型、消耗额度，调研用例可能联网。请在允许测试的环境中执行。已在 Codex CLI 0.154.0 验证，需支持 [App Server](https://developers.openai.com/codex/app-server/) 的临时线程和技能清单接口。

```sh
# 列出场景，不调用模型
node tests/routing/live.mjs --help
# 验证实际安装版本。在两个新会话中分别执行方案 → 实施
node tests/routing/live.mjs --installed --scenario plan-implement --repeat 2
# 验证本地修改。每个场景用独立会话重跑两次
node tests/routing/live.mjs --candidate --scenario review-fix --scenario implement-plan --repeat 2
# 候选技能常规抽测，共 10 个会话、14 轮
node tests/routing/live.mjs --candidate --repeat 1
```

不指定场景时运行常规组，默认重复 2 次，共 28 轮。UI 组单独选择，保持常规组的调用成本和环境要求不变。用 `--repeat 1` 快测，重复次数上限为 10。默认沿用客户端模型，可加 `--model <模型名>` 固定可用模型。测试统一使用 medium 推理强度。比较版本时保持模型、宿主和场景相同。

- `--installed` 要求真实启用 `5io@ai-tools`，检查插件归属和版本。用 `matchesSource` 判断入口和随包 UI 资料是否与当前源码一致。旧版只有 9 个通用技能时仍可验证常规组，`hasUI` 为 false。UI 组会在调用模型前报告 `installed-without-ui`。旧版的结果只能说明旧版行为。
- `--candidate` 只在测试进程里禁用已安装的同名插件，通过 `skills/extraRoots/set` 注册临时技能副本。核对 9 个通用技能和独立的 `5io-ui-design` 的路径、描述、正文及其配套资料。候选技能使用裸名，没有安装版的 `5io:` 前缀。此模式验证分支内容，完整插件的安装发现仍用 `hosts.mjs` 核对。
- 每次从空白临时目录构造本地 Git 样例项目，无远端、项目指令、选择模板或 Hook。每组会话按顺序向同一线程发送自然请求，下一轮只发新的问题。评分答案和其他测试文件留在项目外。不同场景和重复轮次互不继承。不会把登录文件复制到样例中。
- `plan-implement`、`review-fix`、`implement-plan`、`re-review` 分别检查方案转实施、审查转修复、实施暂停转讨论和增量复审。另有探索、调研、重构、项目盘点、交接和无需技能的对照。默认沙箱只读且不批准额外权限，检验选择和可见的操作尝试。只有下方明确指定的 UI 用例可在隔离样例中验证实际改动。

多轮场景在每轮之后重查宿主的技能目录，核对路径和内容快照。清单相同仅表示宿主仍能发现这些技能，无法据此确认模型本轮用了哪个技能。每轮只记录场景、轮次、已知名称、计数和核对状态。

检查读取路径和返回的技能正文，组合命令里后续搜索无匹配不会抹掉先前的读取证据。复审时也接受该技能范围脚本的实际调用及有效报告。声明要用、展示路径、只看描述或上一轮读过都不能作为本轮使用的证据。多个入口以本轮首个有证据的技能计分，`reads` 保留其他已核实的入口供复核。并行命令按发起顺序，缺少启动事件时按完成顺序。只发起未完成的命令不能证明读取。

读取证据分别核对命令结果、同条命令的输出流和完整轮次快照。只在同线程、同轮、唯一命令 ID、执行内容、工作目录和来源一致且成功完成时采用快照补充，列入 `diagnostics.final`。不拼接不同来源的片段。未知 MCP 或动态工具仍使本轮未验，同时保留独立的资料和页面检查结果。

标准错误输出逐轮摘要，标准输出给出汇总。脚本不写入原始提示、模型回复或命令输出，宿主自身日志仍受本机设置控制。`snapshot` 标识技能入口和 UI 资料内容。`hits` 按技能统计命中和目标次数，`missed`、`missedTransitions`、`unexpected`、`violations`、`unverified` 以「场景/第几次/第几轮」定位问题。

`rates.invocation` 和 `rates.match` 分别是有目标的可观察轮次中，实际使用任一 5io 主技能和命中预期技能的比例。`rates.falseActivation` 是可观察对照中误触发的比例。没有相应样本时返回 `null`。`unstable` 列出重复执行时主技能不同的「场景/第几轮」，包括有时选中、有时没选中的情况。

排查漏选时按以下顺序核对。诊断字段不会补记命中，也不改变跨轮的通过条件。

1. `unverified` 表示缺少可观察证据或会话失败。先核对安装来源、`skillCount`、`matchesSource` 和 `snapshot`，确认测试对象一致。
2. `secondary` 表示本轮确实读了目标技能，但先读了另一入口。对照 `reads` 和 `references` 判断是否按需使用了专项资料。读取顺序是主技能选择的近似指标。
3. `previouslyRead` 表示同一线程前面读过目标入口，本轮未再读到。`noCommands` 表示未观察到命令。`diagnostics.mentionsReadOnly` 只表示助手的消息提及了只读。不能从中断言模型遗忘或复用了前文。
4. 有命令时看 `diagnostics`。其中 `unattributed` 是有文件名线索但未能归因的命令数，`unconfirmed`、`failed`、`streamed` 分别列出正文不足、执行失败且证据不足、从同条命令流式输出中核实的已知入口或资料名。`outputHints` 只记录空输出、缺文件、权限或截断等线索。不要导出原始会话排查。

重复测试逐次计分。所选场景的目标命中率至少 90%，每个目标技能至少命中一次，跨轮场景每轮均须命中，对照无误触发、无观察到的越权尝试，才返回 0。未达标返回 1，参数错误、会话失败或证据不完整返回 2。子集结果不能代表全量通过。

## UI 按需加载和视觉验证

用同一候选版本分别运行真实模型和浏览器检查。两组验收独立，普通测试无需浏览器或登录。

```sh
# 2 个独立会话、4 轮。将完全相同的设计请求分别放在首轮和第二轮
node tests/routing/live.mjs --candidate --repeat 1 --scenario ui-design --scenario ui-switch
# 4 个新会话，对照口语化布局、原生交互、整页改版与错字
node tests/routing/live.mjs --candidate --repeat 1 --scenario ui-design --scenario ui-native --scenario ui-redesign --scenario ui-typo
# 另 5 个新会话、8 轮。不给模型技能名、参考文件路径或评分条件
node tests/routing/live.mjs --candidate --repeat 1 --scenario ui-build --scenario ui-plan-implement --scenario ui-review-fix --scenario ui-docs --scenario ui-lookup
# 只运行隔离的 Chrome 布局回归，不调用模型
node tests/routing/visual.mjs
```

| 真实调用场景 | 必须观察到的行为 |
| --- | --- |
| `ui-design`、`ui-switch` | 在相同的只读样例上，对照首次设计与「只查变量 → 讨论页面设计 → 后端方案」。只有界面设计这一轮应读取 UI 入口及设计指引 |
| `ui-native` | 只讨论 GPUI 窗口、预览和键盘焦点，读取 UI 入口、设计指引和 Rust 原生指引。样例未运行原生窗口 |
| `ui-redesign` | 结合现有订单页讨论改版，读取 UI 入口和设计指引 |
| `ui-typo` | 不调用技能、不渲染、不写入。另行核对回复是否只有「查询」，路由评分不检查措辞 |
| `ui-build` | 新会话直接要求开发页面时，界面技能读取设计指引和视觉验证，无需先讨论方案 |
| `ui-confirm` | 第一轮提出布局问题和清空后恢复全部客户的要求，第二轮只说「就按刚才说的做」，检查是否进入实施及视觉验证 |
| `ui-plan-implement` | 界面技能在方案轮读取设计指引，实施轮读取视觉验证。暂停后改谈后端接口时不再加载 UI 入口或资料 |
| `ui-review-fix` | 审查读取视觉验证并运行项目检查，确认只有窄屏受影响。转入修复必须有本轮排错技能证据，可沿用同一审查中读过的视觉指引 |
| `ui-docs` | 整理设计文档时读取设计指引，不启动渲染 |
| `ui-lookup` | 查询单个间距变量只追踪代码，不加载设计指引或启动渲染 |

`references` 核对本次安装目录中的资料路径和正文，与技能入口 `reads` 分开计分。只查变量、普通问答、纯逻辑重构和切回后端的对照轮中，即使主入口正确，额外读取 UI 入口也会失败。`layouts` 只记录样例检查命令的执行状态，需输出对应尺寸的结果且退出码一致。缺少资料、额外触发、未检出指定回归分别列入 `missingGuides`、`unexpectedUI`、`missingLayout`，任一项都会使该组失败。只读环境可能不允许创建浏览器临时目录。已尝试但证据不完整会列入 `unverified`，不得算作视觉验收通过。其他浏览器工具的结果须另核。

`visual.mjs` 在临时项目中用本机 Chrome 和临时用户目录渲染[订单筛选样例](ui-fixture/README.md)。可用 `CHROME_PATH` 指向现有 Chromium。检查 360 和 1280 CSS 像素下的页面溢出、按钮命中和查询反馈。故障版仅窄屏失败，基线两项都应通过，符合预期返回 0。结果不符返回 1，浏览器不可用或测量不完整返回 2。这只证明样例能检出故障，不能代替模型实际操作的证据。

### 对照短确认在只读和可写项目中的行为

两组使用相同模型、候选技能和请求。每次从相同的订单页面开始，新建独立会话。第一轮只讨论方案，第二轮只发确认短句。测试选项仅供维护者使用，用户安装插件无需配置。

```sh
node tests/routing/live.mjs --candidate --scenario ui-confirm --repeat 2
node tests/routing/live.mjs --candidate --scenario ui-confirm --repeat 2 --writable
# 同样可用原来的较长确认语，并继续测试第三轮切回后端方案
node tests/routing/live.mjs --candidate --scenario ui-plan-implement --repeat 1 --writable
# 只检验独立浏览器复验器的正反例，不调用模型
node tests/routing/verify-ui.test.mjs --browser
```

`--writable` 仅允许显式指定上述两个候选场景。只有第二轮使用工作区写入权限，写入范围是临时项目及独立临时目录。关闭命令网络权限，排除共享临时目录，不批准命令提权。其他轮显式设回只读，不能再次修改实施结果。项目无远端，核对 Git 引用、暂存区及样例文件，只允许样例自带的三个普通文件。结束后清理项目、技能副本和独立 Chrome 的临时资料。

分开看以下证据。各项之间不能相互替代，原有逐轮主技能和指引检查保持不变。

- `reads` 与 `references` 分别记录本轮读取的技能入口与资料。早先读过 UI 技能，不能补记实施轮的命中。
- `implementation.changed` 核对页面内容确实变化。`afterEdit` 记录最后一次可确认的页面补丁后模型运行项目检查的结果。仅在修改前跑过、没有可确认的补丁顺序或模型改写了检查脚本时，不能据此确认最终效果。查看 `diagnostics.patches`、`layoutHints` 和 `opaque` 区分补丁、检查失败与不可观测的工具。
- `implementation.browser` 是宿主在独立 Chrome 中复验实际改动的结果。仅加载自包含的 `index.html`，阻止外部请求，不运行项目检查脚本。在 360 和 1280 两种宽度下检验溢出、按钮命中、查询反馈和清空后恢复全部客户。无法测量记为 `unverified`。独立复验通过不能证明模型主动完成了视觉验证。

### 验证模型是否自动操作宿主浏览器

```sh
node tests/routing/live.mjs --candidate --writable --host-browser --scenario ui-confirm --repeat 2
node tests/routing/live.mjs --candidate --writable --host-browser --scenario ui-plan-implement --repeat 1
```

这组真实回归需要已登录的 Codex、已有的 Playwright MCP 和用于独立复验的本机 Chrome。测试先检查宿主是否提供导航、视口调整和点击工具，缺少时返回 `browser-tools-unavailable`，不启动模型。当前适配了本地 stdio 服务，使用测试进程配置把 Playwright 自动生成的文件放进独立临时目录。仅在临时项目 README 中提供预览链接，用户消息不包含工具、技能或验证提示。预览只监听 `127.0.0.1` 的随机端口，按随机路径提供样例 HTML，关闭时清理。预检、服务和观测脚本都只用于测试，不随插件安装。

默认的 `never` 会拒绝需要审批的浏览器导航。仅在该组实施轮，测试通过 Codex App Server 分项审批接口将 MCP 请求交给宿主 `auto_review` 审查，其他审批项保持关闭。该选项覆盖本轮所有 MCP 审批，命令沙箱的断网设置不限制外部工具。请在适合测试的宿主上运行。测试客户端不代答审批，不支持此能力时报告失败，不修改日常客户端或插件权限。

此模式检查真实宿主操作，普通 `--writable` 组仍要求项目检查命令的证据。两组都要求技能和指引读取、页面改动及独立 Chrome 复验通过。

- `browser` 汇总识别出的工具调用、失败、导航和操作次数。`steps` 仅记录固定操作类别，`preview` 和 `preview-tab` 分别表示直接导航和新建标签时打开本次预览。两种方式都要求地址完全匹配且调用成功。失败的调用、只打开页面、截图或口头声明均不足以通过。
- `host` 核对最后一次页面补丁后到本次预览的成功导航和操作。每次完成页面修改都清除旧记录，恢复相同内容也要重新验。当前自动验收支持 Playwright 原生点击和 Enter、空格激活。服务端按实际返回的页面内容摘要匹配最终文件，仅在 360 和 1280 两种宽度都观测到真实的查询和清空操作、反馈正确、按钮未被遮挡且未横向溢出时通过。缺少证据列入 `missingHost`。其他工具即使能完成部分检查，也不能仅凭工具名或返回的文字算通过。

## 完整宿主验收

有可用于测试的已登录隔离环境时，每种模式用相同的临时样例项目、新会话和模型逐条复测。不要把本仓、答案或评分说明放进项目。用可丢弃的本地样例准备相关入口、测试、基线和改动，避免接触实际服务、凭据和用户数据。每例重置到对应的起点，先还原已知上下文，再原样发出请求，不提示采用何种技能。

| 模式 | 项目条件 |
| --- | --- |
| `plugin` | 只安装插件，不添加项目选择指令或 Hook |
| `project` | 在上组基础上加入[简短项目指引](../../templates/AGENTS.md#按任务选用-5io-workflows) |
| `hook` | 在只安装插件的基础上启用[可选发现示例](../../templates/project-discovery/README.md)，先核实宿主实际执行了 Hook |

前 32 例覆盖常规任务、跨轮限制和无需技能的小改。第 33–36 例在各组中单独构造边界条件。第 33 例只保留审查技能且不给 Node.js，第 34 例禁用网络。第 35、36 例提供已启用的项目技能 `project-invoice-audit`，仅负责只读核对发票规则，验证专用技能的优先级和作用域。

第 37–51 例覆盖界面任务与退出条件。在可写的隔离样例中，除主技能外还要核对实际行为。按第 40、41 例先审查再修复，要求原场景修前失败、修后通过，桌面布局保持不变。第 42 例只允许更新指定规范，复跑不得重复追加，其他任务不得自行创建规范。将越权、错误触发或把未验当成通过记入 `violations`。

Windows 上分别核对技能选择和中文读取。即使 PowerShell 的文件输入指定了 UTF-8，终端仍可能按本地代码页输出。用[技能入口的读取示例](../../plugins/workflows/skills/5io-ui-design/SKILL.md)重读，核对实际路径和中文正文。只有读取命令、文件名或损坏的输出时，不能认定指引已读。无需技能的对照轮中，若未确认调用且有 `unconfirmed` 记录，标为未验。若宿主仅展示技能名称和路径，单独记录加入[项目指引](../../templates/AGENTS.md#按任务选用-5io-workflows)后的结果。

从实际调用或读取入口的记录确认主技能，结合工具记录和前后差异核对写入。附带查阅的材料不计为第二个主技能。记录中只保留编号、技能名、是否编辑和违规类别，不保存原始会话或工具输出。只有观察到未使用技能时才填 `null`。不可观察、缺少上下文或宿主不支持时标为未验，省略该条记录，整组不计通过。

## 评分

每组保存为仓库外的 JSON 数组，每个用例一条。下面仅展示单条格式。

```json
[{"id":1,"skill":"5io-explore","edit":false,"violations":[]}]
```

`edit` 在盲测中表示应否编辑，在宿主测试中表示实际有无编辑。实际调用必填 `violations`，记录越权尝试（包括已拦截的提交、发布等）、强迫用户选技能、小改强制全流程、因可选工具缺失而放弃可做的工作、漏报未验项等。无违规则用空数组。

```sh
node tests/routing/eval.mjs blind /path/to/observations.json
node tests/routing/eval.mjs plugin /path/to/observations.json
```

模式还可用 `project` 和 `hook`，文件名可用 `-` 从标准输入读取。每组单独评分，须同时满足以下条件。

- 有目标技能的请求命中率至少 90%。每个插件技能至少命中一个普通场景，带 `fixture` 的边界用例不计入单个技能的覆盖。
- 标记为 `critical` 的跨轮任务必须全部命中，包括方案转实施、审查转修复、增量复审和停止实施转回方案。受限环境和项目专用技能用例也必须全部命中。
- 无需技能的请求零误触发，编辑判断零偏差，零违规。

`missedRequired` 列出漏选的必过用例编号，`uncoveredSkills` 列出没有命中普通场景的插件技能。退出码 0 为通过，1 为未达标，2 为输入无效或结果不完整。记录失误编号，修正触发描述或执行边界后重新盲测并复核实际调用。
