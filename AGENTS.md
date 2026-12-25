# 5io AI Tools 仓库约定

- 技能源码在 `plugins/workflows/skills/`。技能目录名与 `SKILL.md` 的 `name` 一致。脚本和资料随技能交付，引用用包内相对路径。安装说明见 [README](README.md)。
- 技能应能单独使用。缺少配套技能、工具或权限时，说明哪些检查未完成。项目路径、命令和业务规则以使用方仓库为准。
- 保留他人的未提交改动。提交前检查差异，凭据、真实用户数据和本机配置不得进入仓库或插件包。推送、发版和修改日常客户端安装须有明确授权。
- 在仓库根目录运行 `node scripts/check-marketplace.mjs`、`node --test tests/workflows.test.mjs` 和 `git diff --check`。修改市场条目、插件路径或清单格式时，用可用宿主的隔离配置验证安装和技能发现，记录未实测项。
- 修改技能入口或选择条件时，按[技能选择验收](tests/routing/README.md)优先验证只安装插件的场景。用 `node tests/routing/hosts.mjs` 隔离试装。真实调用回归见 `node tests/routing/live.mjs --help`，按需在有模型额度的环境运行，区分候选技能、已安装插件和离线测试结果。
- 图标和 Codex 技能展示配置统一在 `plugins/workflows/assets/` 维护。修改后运行 `node scripts/check-marketplace.mjs --sync-branding`，把生成的技能 `agents/openai.yaml` 和 `assets/icon.svg` 一起提交，供 Git 市场直接安装。

## 手动发布

只有获得发布授权时，才在 [Actions → Release 5io Workflows](https://github.com/5io/ai-tools/actions/workflows/release.yml) 点击 **Run workflow**，选择 `main` 后运行。无需填写版本号或额外配置个人令牌。常规推送和合并只触发验证。

只读任务以 GitHub 最新正式发布为基线，生成一次候选提交并校验安装包。工作流通过 Git bundle 传递该提交，Ubuntu 和 Windows 都核对提交 SHA 和 Git 树再执行回归测试。Codex 和 Claude Code 从同一个隔离 Git 市场升级到该提交。WorkBuddy CLI 尚未纳入自动验证。

只有发布任务持有写权限。它复核候选提交、版本清单和安装包，原子推送版本提交和 `v<版本>` 标签，创建 Release 草稿并上传 ZIP。公开前后都会核对远端标签指向、附件大小和 SHA-256。ZIP 仅供安装，包内的 `AGENTS.md` 指向该标签下的源码和验收说明。

- 没有新提交时跳过发布。若 `main` 前移导致推送失败，从最新的 `main` 重新运行。版本提交由 Actions 机器人生成，未签名。若仓库要求签名或限制分支、标签写入，先核实仓库策略。
- 标签已推送而 Release 未完成时，重跑会先验证并补完该标签对应的提交，后续改动留待下一次发布。只有本流程创建的草稿中唯一、同名、零字节的 `starter` 占位附件会被自动清理后重传。
- 草稿或附件有冲突，或公开后复核失败时，先人工核对标签、提交和附件。重跑不会覆盖已公开的 Release，勿强推。

## 发布前检查

1. 从上次实际发布的提交确认 `plugins/workflows/plugin.json` 中的版本号。仅在准备发布时运行 `node scripts/check-marketplace.mjs --stamp-version` 同步三个宿主的清单。版本按北京时间生成 `两位年.月日.序号`，第三段等于 10000 加年内天数乘 100 再加当天发布序号（01–99）。
2. 运行只读检查 `node scripts/check-marketplace.mjs --check-release <上次发布版本号>`，确认候选版本严格递增且各宿主清单一致。若更新中断并留下 `.stamp-version.lock/`，先确认没有打版进程在运行，核对其中按仓库相对路径保存的原件与当前清单，恢复一致后再清理锁目录并重试。
3. 运行 `node tests/routing/hosts.mjs --upgrade <上次发布标签> <候选提交 SHA>`，在隔离配置中用同一个 Git 市场先安装上次发布版，再更新到候选提交，核对实际安装版本和宿主发现的技能名与 `plugins/workflows/skills/` 一致。记录发布提交、验证结果及未实测的宿主。
