# Rust 原生界面 · 展开工单摘要

先核对项目的 Cargo.toml、Cargo.lock、Git 修订和组件封装。只读目标框架一节。以下是两个独立的视图片段，省略窗口启动、主题和业务数据。初始收起，点击后显示摘要并改为“收起”，再点恢复。示例只演示布局与状态更新，交付时复用项目的可访问按钮并验证键盘操作。

## GPUI 0.3.0

[GPUI 入门](https://gpui.rs/) · [焦点](https://gpui.rs/docs/concepts/focus/) · [动作与按键绑定](https://gpui.rs/docs/concepts/actions/)

```rust
use gpui::{Window, div, prelude::*};

#[derive(Default)]
struct Ticket {
    open: bool,
}

impl Render for Ticket {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let toggle = div()
            .id("ticket-toggle")
            .child(if self.open { "收起" } else { "展开" })
            .on_click(cx.listener(|this, _, _, cx| {
                this.open = !this.open;
                cx.notify();
            }));

        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(div().flex().gap_2().child("工单 42").child(toggle))
            .when(self.open, |view| view.child("无法保存草稿"))
    }
}
```

状态由视图实体持有，监听器修改后通知重绘。重复行可用 `.id(("ticket", ticket_id))`，其中 `ticket_id` 为稳定的 `usize` 业务标识。

可点击的 div 仍需处理焦点、键盘和辅助功能。自定义时用 `cx.focus_handle()` 创建并保存 `FocusHandle`，用 `.track_focus(&self.focus)` 关联元素。在应用初始化时通过 `cx.bind_keys` 注册限定上下文的 `KeyBinding`，让 `.on_action` 和点击调用同一操作。

等高长列表可用 `uniform_list`。行内展开会改变高度，改用可变高度列表或把摘要放在独立详情区。

## CPUI 0.4.3

[CPUI 入门](https://cpui.io/guides/guide/) · [布局](https://cpui.io/guides/layout/) · [键盘与辅助功能](https://cpui.io/guides/accessibility/)

```rust
use cpui::{App, Ui};

#[derive(Default)]
struct Ticket {
    open: bool,
}

impl App for Ticket {
    fn ui(&mut self, ui: &mut Ui<'_>) {
        ui.column().gap(8).children(|ui| {
            ui.row().gap(8).children(|ui| {
                ui.text("工单 42");
                let label = if self.open { "收起" } else { "展开" };
                if ui.button(label).clicked() {
                    self.open = !self.open;
                }
            });
            if self.open {
                ui.text("无法保存草稿");
            }
        });
    }
}
```

`App::ui` 一帧内可能调用多次。把提交等副作用放在[按钮](https://cpui.io/components/button/)的 `.clicked()` 等响应分支内，避免重绘时重复提交。后续分支能读到新值，已构建的标签在下次绘制时更新。标准按钮用 Tab 或 Shift+Tab 移动焦点，Enter 或空格激活，避免额外监听同一按键导致双触发。

普通动态行用 `ui.key(ticket.id, |ui| { /* 行内容 */ })`。长列表用 [ui.list](https://cpui.io/components/list/) 的 `show` 构建可见行，重排时用 `.row_key(|i| tickets[i].id)` 指定稳定键，变高内容可用 `estimated_row_height`。展开状态也按工单标识保存。

## 窗口验收

按框架的逻辑尺寸布局，避免按屏幕倍率重复放大或套用浏览器断点。在项目支持的缩放下缩窄窗口，核对文字换行、按钮命中和焦点指示。用鼠标和键盘分别展开、收起，检查每次只切换一次，标签和摘要一致，焦点仍可继续操作。
