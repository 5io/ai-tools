# 可选的项目能力发现

日常使用 5io Workflows 只需安装插件。项目已有较多专用技能或规则、会话经常漏读时，可以用这份只读清单辅助定位。清单不注册技能、不验证工具连接，也不授予执行权限。

## 先手动核对

使用 Node.js 24，在目标项目中执行以下命令。将示例路径替换为已安装的 `5io-explore/scripts/project-discovery.mjs` 的绝对路径，或从仓库复制这份[独立脚本](../../plugins/workflows/skills/5io-explore/scripts/project-discovery.mjs)到可信的固定位置。

```sh
node "/ABSOLUTE/PATH/TO/project-discovery.mjs"
```

脚本从当前目录向上找最近的 Git 仓库或 worktree，找不到时使用当前目录。要指定其他项目或无 Git 项目的根目录，加 `--repo "项目根目录"`。脚本不执行项目命令、不联网、不写缓存。

- `entries` 列出常见项目指令、说明或构建入口。`knowledge` 提示是否存在 `.agents/knowledge/README.md`。
- `rules` 和 `skills` 在 `.agents`、`.claude`、`.codebuddy` 和 `.github` 下查找直属的 `rules/*.md` 和 `skills/*/SKILL.md`。这只说明项目有这些文件。其他目录和模块级规则仍按项目指引查找。
- 每个目录最多检查 64 项，清单限长约 4,000 字符，不跟随项目内的符号链接。手动模式只从技能文件前 2 KiB 提取简单单行描述，最多显示 120 个字符。请只在可信项目中使用，不要在描述中存放敏感数据。`incomplete: true` 表示有截断、跳过的路径或未能提取的描述，需按任务手动核对。

## 可选的 Codex SessionStart

1. 确认宿主支持[项目 Hook](https://learn.chatgpt.com/docs/hooks)，项目和脚本可信，且能找到 Node.js。先加 `--hook` 手动检查输出。该模式仅将路径和清单状态提供给会话，省略项目自由文本。
2. 需要启用时，在目标项目的 `.codex/hooks.json` 中合并[示例](hooks.json)的 `SessionStart` 项，保留其他配置并避免重复注册。将命令中的占位路径替换为可信脚本的实际绝对路径，Windows 可使用 `C:/tools/project-discovery.mjs`。若安装路径带版本号，升级后需重新核对路径。
3. 在 Codex 中审查并信任此 Hook 后新开会话。通过 Hook 记录核实执行情况，再请助手只读列出发现的项目规则和技能，对照手动清单。未信任、宿主不支持或脚本缺失时，沿用宿主原有的技能发现和项目指令。

脚本以会话工作目录定位项目。读取失败时仅提供手动核对提示，不阻断会话。停用时移除本示例添加的条目即可。
