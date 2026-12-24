---
name: 5io-refactor
description: "Use when the user authorizes a behavior-preserving refactor, such as splitting files or modules, simplifying internals, or removing duplication. Use 5io-plan for planning only and 5io-code-review to review existing changes."
---

# 等价重构

1. 从实际入口追到调用方，明确要改善的结构和必须保留的外部行为。按实际影响核对输入输出、错误、副作用、数据兼容性及调用顺序。先用现有测试或代表样本记录改动前的表现，有关键覆盖缺口时补一个守住行为的用例。
2. 按边界拆成能单独验证的小步。纯搬移尽量单独完成，核对引用、注册和构建入口。内部重写要解释等价依据，发现旧缺陷时单独记录。需要改变接口、数据或用户行为时，先说明取舍并确认范围。
3. 逐步复跑改动前的检查，比对成功、边界和失败路径的结果。检查相关调用方和新旧数据兼容性。无法取得对照证据的场景标为待验证。
4. 交付时说明改了哪些结构、前后验证结果以及未核实的边界。按风险和授权安排 [5io-code-review](../5io-code-review/SKILL.md)，提供基线、待审版本和等价证据。单独使用本技能时可按同一清单自查。项目要求的独立审查还没完成时，列为合并前待办。
