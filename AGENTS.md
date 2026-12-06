# 5io AI Tools 仓库约定

- 七个技能的源码在 `plugins/workflows/skills/`。技能目录名与 `SKILL.md` 的 `name` 一致。脚本和资料随技能交付，引用用包内相对路径。安装说明见 [README](README.md)。
- 技能应能单独使用。缺少配套技能、工具或权限时，说明哪些检查未完成。项目路径、命令和业务规则以使用方仓库为准。
- 保留他人的未提交改动。提交前检查差异，凭据、真实用户数据和本机配置不得进入仓库或插件包。推送、发版和修改日常客户端安装须有明确授权。
- 在仓库根目录运行 `node scripts/check-marketplace.mjs`、`node --test tests/workflows.test.mjs` 和 `git diff --check`。修改市场条目、插件路径或清单格式时，用可用宿主的隔离配置验证安装和技能发现，记录未实测项。
- 图标和 Codex 技能展示配置统一在 `plugins/workflows/assets/` 维护。修改后运行 `node scripts/check-marketplace.mjs --sync-branding`，把生成的技能 `agents/openai.yaml` 和 `assets/icon.svg` 一起提交，供 Git 市场直接安装。
- 发布前运行 `node scripts/check-marketplace.mjs --stamp-version` 同步三个宿主的插件清单，并核对发布提交与验证结果。版本以 `plugins/workflows/plugin.json` 为源。按北京时间生成 `两位年.月日.序号`，第三段等于 10000 加年内天数乘 100 再加当天发布序号（01–99）。
