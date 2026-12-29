---
name: 5io-ui-design
description: "按钮放哪、手机和电脑怎么布局、窄窗口如何预览详情、键盘焦点怎么走？涉及页面或组件的布局和交互设计时先用本技能，只给方案也适用。Design, build and visually verify web or native UI (GPUI, CPUI). 包括接续已确认的界面开发和整理 DESIGN.md。仅查代码、改错字或设计后端接口时跳过。"
---

# 界面设计与视觉验证

```powershell
# Windows shell only: if Chinese is garbled, reread SKILL.md before continuing.
# For each file use its actual path. Run directly, without a PowerShell output pipe.
node -e "process.stdout.write(require('fs').readFileSync(process.argv[1]))" -- 'path/to/SKILL.md'
# If Node is unavailable, use a UTF-8 file reader or rg '^' -- 'path/to/SKILL.md'.
```

以本轮的交付物为准。界面方案和页面开发直接按下方对应步骤处理。下一轮转向接口、存储或其他非界面工作时停止界面检查，保留已有改动和有效限制。改谈技术方案时，先读可用的[方案技能](../5io-plan/SKILL.md)，只读核对新目标的现有接口与约束，缺少该技能时直接给出取舍与验收条件。

资料路径从当前 `SKILL.md` 所在目录解析。单独打开本阶段所需的指引，确认读到正文。不要把读取和项目搜索、构建或启动浏览器串在同一条命令里。优先采用用户设计稿、项目规范、组件和主题变量，再核对同类页面。只有缺少依据时才查[官方设计体系速查](references/design-systems.md)。

- **讨论界面**。读取[界面设计决策](references/ui-design.md)，对照项目现有实现给出布局、交互取舍和可观察的验收条件。涉及 GPUI 或 CPUI 的焦点、键盘或列表行为时，查[目标框架的交互约束](references/rust-ui.md)。只要求方案时不改文件、不启动渲染。
- **接续已确认的方案**。上一轮已给出明确的界面方案，本轮只说“就按刚才说的做”也进入开发。重新打开本技能核对开发步骤，沿用选定的布局、验收场景和仍有效的操作限制。按本轮实际权限判断能否写入。若仍只读，说明阻塞和待验项。
- **开发页面或组件**。直接开发先读[界面设计决策](references/ui-design.md)，接续方案复用已核实的设计依据。动手前单独读取[视觉验证](references/visual-verification.md)，找到项目预览入口和受影响的尺寸、状态与操作。按需查 [GPUI 或 CPUI 示例](references/rust-ui.md)。改后 Web 用宿主浏览器工具打开最新预览，原生用项目窗口或模拟器，操作新控件并核对结果，补相关测试。修正后同条件复测。
- **验证现有界面**。仅取[视觉验证](references/visual-verification.md)中相关检查。审查时只读对比基线，排错时固定复现条件，等价重构时对照改前改后的效果和操作。沿用本轮主任务的范围与权限，不能据此扩大为改版。
- **整理设计规范**。按[界面设计决策](references/ui-design.md)维护用户指定的文档，核实变量和组件来源。仅在用户要求时写入。只写文档不改代码、不启动浏览器。

资料或配套技能不可用时，仍按上述步骤使用项目已有条件完成可做的部分。工具受限时区分源码推断和实际观测，不把编译成功当作视觉验收通过。
