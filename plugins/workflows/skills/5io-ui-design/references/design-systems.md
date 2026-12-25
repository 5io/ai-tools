# 官方设计体系速查

仅在现有设计依据有缺口或用户要求比较时，按平台和具体问题选用下表。沿用项目组件、单位和断点。下列数字属于各自体系，避免把它们叠加成一套全局限制。

| 要解决的问题 | 可借鉴的做法 |
| --- | --- |
| Apple 平台的阅读顺序与窗口适配 | [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/layout) 用对齐和缩进表达层级，遵守安全区域，放大文字后仍能阅读和操作。 |
| 列表与详情在不同宽度下切换 | [Material Design 3](https://m3.material.io/foundations/layout/canonical-examples/overview) 的[自适应布局示例](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts)在宽窗并排显示两栏，在窄窗切换单栏，窗口变化时保留选择。 |
| 工具栏中图标、文字与操作分组 | [Fluent 2](https://fluent2.microsoft.design/layout) 用远近表达相关性。以 4px 为基础，允许图标为视觉对齐做细微调整。 |
| 密集表格与页面区块的间距 | [Carbon](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview) 用较小的间距刻度处理组件内部关系，较大的刻度控制布局密度，按空间选取合适的变量。 |
| 同类组件跨页面保持一致 | [Atlassian Design](https://atlassian.design/foundations/spacing/) 以 8px 为基准，使用包含分数倍的间距变量代替散落的像素值。 |
| 后台筛选区与内容列对齐 | [Ant Design](https://ant.design/docs/spec/layout/) 用 24 栏栅格组织列宽与栏间距，按可用空间分配内容区域。 |

日常可直接使用以上原则。需要核实版本、精确参数或平台限制时再查对应官方资料。无法联网时说明哪些细节未核实。
