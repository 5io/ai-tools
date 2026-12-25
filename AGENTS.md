# 5io AI Tools 仓库约定

- 技能源码在 `plugins/workflows/skills/`。技能目录名与 `SKILL.md` 的 `name` 一致。脚本和资料随技能交付，引用用包内相对路径。安装说明见 [README](README.md)。
- 技能应能单独使用。缺少配套技能、工具或权限时，说明哪些检查未完成。项目路径、命令和业务规则以使用方仓库为准。
- 保留他人的未提交改动。提交前检查差异，凭据、真实用户数据和本机配置不得进入仓库或插件包。推送、发版和修改日常客户端安装须有明确授权。
- 在仓库根目录运行 `node scripts/check-marketplace.mjs`、`node --test tests/workflows.test.mjs` 和 `git diff --check`。修改市场条目、插件路径或清单格式时，用可用宿主的隔离配置验证安装和技能发现，记录未实测项。
- 修改技能入口或选择条件时，按[技能选择验收](tests/routing/README.md)优先验证只安装插件的场景。用 `node tests/routing/hosts.mjs` 隔离试装，区分技能可见、盲测选择和宿主实际调用。
- 图标和 Codex 技能展示配置统一在 `plugins/workflows/assets/` 维护。修改后运行 `node scripts/check-marketplace.mjs --sync-branding`，把生成的技能 `agents/openai.yaml` 和 `assets/icon.svg` 一起提交，供 Git 市场直接安装。

## 手动发布

只有获得发布授权时，才在 [Actions → Release 5io Workflows](https://github.com/5io/ai-tools/actions/workflows/release.yml) 点击 **Run workflow**，选择 `main` 后运行。无需填写版本号或额外配置个人令牌。常规推送和合并只触发验证。

工作流复用 Ubuntu 和 Windows 检查，在只读任务中以 GitHub 最新正式发布为基线，自动打版、校验 ZIP，并从同一个隔离 Git 市场实测 Codex 和 Claude Code 升级。WorkBuddy CLI 尚未纳入自动验证。只有发布任务持有写权限，它重建并核对已验收的 Git 树，原子推送版本提交和 `v<版本>` 标签，再创建带安装包和自动生成说明的 GitHub Release。

没有新提交时跳过发布。运行期间若 `main` 前移或跨北京时间日期导致候选版本变化，从当前 `main` 重新运行。标签已推送而 Release 未完成时，重跑会先补完该版本，不重复升版。若提示草稿或附件冲突，先核对标签、提交和附件，勿覆盖已有发布或强推。发布规则或分支保护若禁止 Actions 写入，先核实仓库策略。

## 发布前检查

1. 从上次实际发布的提交确认 `plugins/workflows/plugin.json` 中的版本号。仅在准备发布时运行 `node scripts/check-marketplace.mjs --stamp-version` 同步三个宿主的清单。版本按北京时间生成 `两位年.月日.序号`，第三段等于 10000 加年内天数乘 100 再加当天发布序号（01–99）。
2. 运行只读检查 `node scripts/check-marketplace.mjs --check-release <上次发布版本号>`，确认候选版本严格递增且各宿主清单一致。若更新中断并留下 `.stamp-version.lock/`，先确认没有打版进程在运行，核对其中按仓库相对路径保存的原件与当前清单，恢复一致后再清理锁目录并重试。
3. 运行 `node tests/routing/hosts.mjs --upgrade <上次发布标签> <候选提交 SHA>`，在隔离配置中用同一个 Git 市场先安装上次发布版，再更新到候选提交，核对实际安装版本和宿主发现的技能名与 `plugins/workflows/skills/` 一致。记录发布提交、验证结果及未实测的宿主。
