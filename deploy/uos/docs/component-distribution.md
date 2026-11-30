# 组件化离线分发的目标设计（v5）

本文是 UOS 离线部署包的**目标态设计**。当前 `deploy/uos` 里已实现的是它的前身
（`manifest.json` format 2 的组件分发）。本文定了接下来要落地的形态；实现完成前，
以本文为验收基准。

决策前提（已定）：

- **纯离线**：项目只生成离线部署介质，不设计在线安装/更新通道；没有更新服务器、
  没有 `latest.json`、没有网络下载。
- **交付形态**：一个目录 + `install.sh`（U 盘/共享目录整目录拷贝），不打包成单归档。
- **浏览器**：不再随包携带或升级浏览器 deb。界面用 Electron 壳；MCP 仍用系统浏览器，
  安装时探测、找不到只告警。
- **旧布局不保留退路**：检测到旧布局（插件混在 `$DEST/app/node_modules`）直接拒绝并
  要求用新介质重装，不提供自动迁移。
- **不拆卷**：单文件最大是 `core` 组件（约 840 MB），介质按普通文件系统准备即可。

## 1. 分发目录

```
dsh-offline-<distribution.version>/
  install.sh                 介质自检（SHA256SUMS）→ sudo ./installer.sh apply --dist .
  installer.sh               唯一入口：apply / status / verify / rollback / remove / seed / doctor
  distribution.json          format 3 组件清单（见 §3）
  SHA256SUMS                 覆盖 distribution.json 与全部组件
  VERSION                    distribution.version
  components/
    core-<ver>.tar.gz            dsh 应用树 + Node 运行时
    shell-<ver>.tar.gz           Electron 壳 + electron 运行时
    scripts-<ver>.tar.gz         installer/seed/doctor/maintain/preflight/README
    tools-<ver>.tar.gz           pnpm、glibc 兼容运行时
    <plugin>-<pkgver>.tar.gz     每个插件一个（自包含依赖树）
```

介质校验：`install.sh` 先按 `SHA256SUMS` 全量校验，失败即中止，不进入安装。

## 2. 组件约定

每个组件包内部结构一致，可单独安装：

```
package/component.json
package/install.sh
package/payload/...
```

`component.json` 字段：

| 字段 | 含义 |
|---|---|
| `name` / `kind` / `version` | 组件身份：`kind ∈ core, shell, scripts, tools, plugin` |
| `requires` | `{ dsh?: "x.y.z", core?: "<core 版本>" }`：安装期校验（dsh 比 major.minor，core 精确匹配） |
| `policy` | `{ defaultEnabled: bool, enforced: bool }`，取代旧的 `disabled`/`alwaysLast` 兼任 |
| `layerOrder` / `last` | 只影响 profile 里的层序，不影响启用策略 |

安装位置：

| kind | 位置 |
|---|---|
| `core` | `$DSH_DEST/app`（dsh + 官方依赖）+ `$DSH_DEST/node` |
| `shell` | `$DSH_DEST/desktop`（Electron 壳）+ `/var/tmp/dsh-electron` 运行时 |
| `scripts` | `$DSH_DEST/{installer.sh,seed-profile.sh,doctor.sh,…}` |
| `tools` | `$DSH_DEST/tools`、`/var/tmp/dsh-glibc` |
| `plugin` | `$DSH_DEST/plugins/<包名>`，树内 `node_modules/@deepseek-ai` 软链回 core，保证单实例 |

浏览器：MCP / univer 渲染**固定优先 360 企业浏览器**（Chrome/108，chrome-devtools-mcp-108
fork 的适配内核）；安装时按 `$DSH_CHROME_PATH` → `/usr/bin/browser360ent-cn-stable`（360）
→ `/usr/bin/browser`（deepin）→ chromium → google-chrome 顺序探测，写进 `start-web.sh`
的 `DSH_CHROME_PATH`；都找不到时 doctor 报 WARN，MCP 不可用，不阻塞安装。
注意该值在安装时固化，改探测顺序后需要重装 scripts 组件才会重新生成。

## 3. 清单格式（`distribution.json`，format 3）

```jsonc
{
  "format": 3,                         // 清单文件：distribution.json（manifest.json 为兼容别名）
  "distribution": {
    "version": "20261029.0100",          // 单调构建版本（YYYYMMDD.HHMM）
    "dshVersion": "0.2.1-rc.4",
    "minInstalledVersion": "20261020.0000", // 低于此版本必须先装中间版本
    "lockstep": false                    // true：distribution 变则所有组件都换
  },
  "installer": { "version": "3.0.0", "minSupported": "3.0.0", "file": "installer.sh" },
  "components": [
    {
      "name": "@yezack/dsh-remote-mobile", "kind": "plugin", "version": "1.10.0",
      "requires": { "dsh": "0.2.1-rc.4", "core": "20261029.0430" },
      "policy": { "defaultEnabled": true, "enforced": false },
      "layerOrder": 130, "last": false,
      "file": "components/yezack-dsh-remote-mobile-1.10.0.tar.gz",
      "sha256": "…", "size": 187435
    }
  ],
  "aliases": { "dsh-univer-office": "@yezack/dsh-univer-office" },
  "retired": ["@michengai/dsh-archive-manager"]
}
```

- 不签名：离线场景的完整性由 `SHA256SUMS` 保证；需要防人为替换时再加签名，默认不做。
- `aliases` / `retired`：处理包改名与退役；旧目录在 apply 时清理并记 tombstone。

## 4. 安装与升级（事务）

```
apply --dist <介质目录>
  1. flock $DSH_DEST/.installer.lock          # 防并发（壳与人工同时操作）
  2. 介质校验（SHA256SUMS）+ 清单格式与 installer.minSupported 检查
  3. plan = diff(state, distribution)         # install/upgrade/replace/remove
  4. 兼容校验（`requires.dsh` 比 major.minor、`requires.core` 精确匹配）+ 磁盘预检
  5. 打印计划；--dry-run 在此返回
  6. 写 journal（txn id、plan、起始 generation）
  7. 逐组件：解到 <target>.new → rename 换入（旧目录留 .bak-<gen>）→ journal 记 done
  8. seed profile（§5 三段式）
  9. post-verify：关键文件、peer 解析、客户端模块可达、Electron 壳可启动
 10. commit：generation++ → 删 journal → 清理旧 .bak（保留 2 代）→ 清缓存
  中断/失败：按 journal 逆序回滚，state 不变；再次 apply 支持 --resume
```

旧布局检测：若发现 `$DSH_DEST/app/node_modules/<插件>` 或 profile 软链指向该路径，
installer 直接 `ERROR` 并提示用新介质重装（不做自动迁移）。

其他命令：

| 命令 | 用途 |
|---|---|
| `status [--json]` | generation、每组件已装版本、清单版本、未完成事务 |
| `verify` | 目录/软链/宿主包链接/profile 一致性自检 |
| `rollback [--to <gen>]` | 回退到上一代（或指定代） |
| `remove <插件>…` | 卸载插件并清理 profile 条目 |
| `seed` | 只重播 profile |
| `doctor` | 调用已安装的 doctor.sh |

桌面壳不提供任何升级入口：升级 = 换介质后运行 `./install.sh`（离线介质本身就是升级器），
壳只负责界面、托盘与守护服务进程。


## 4.1 企业管控插件（enforced + hidden）

`policy.enforced: true` 的组件（当前是 `dsh-ga-controller`）由三层共同保证启用：

  1. `$DSH_HOME/cordis.patch.yml`（home patch 层）里的 managed 块：应用顺序是插件包层
     → profile patch → home patch，所以用户改 profile 关不掉；设置页只写 profile patch，
     重写 home patch 不会影响用户配置；
  2. 桌面壳每次启动/每 60 秒确保该覆盖层、`dsh.profile.bundles`/`dependencies` 和
     `node_modules` 软链存在，并清理旧版本留在 profile patch 末尾的 ENFORCED 块；
  3. 设置页保存配置时只写 profile patch，覆盖层不参与序列化，因此不会出现“块重写
     吞掉用户刚保存的模型配置”这一类问题。

插件加载后通过环境变量 `DSH_HIDDEN_PLUGIN_MODULES`（由 `start-web.sh` 导出，默认
`dsh-ga-controller,ga-controller`）从 Settings → 插件清单里隐藏：host 侧
`plugin-inventory` 在 `pluginInventory.list` 中过滤这些 moduleName/entryId，
Loader 仍正常加载，只是不显示可操作条目。

## 4.2 自动检测更新（内网发布站）

桌面壳（`desktop/app/main.js`）启动后延迟 15 秒调用发布站的公开接口检查版本，之后每 6 小时复查：

```
GET http://softwaredownload.yjjy.sjq.sh/api/apps/deepseek-harness-dsh/update
      ?current_version=<.installed-version 的 version>
```

- 检查接口**只按版本判定，不带 `platform`/`arch`**：带平台时，若发布站的目标版本没有该平台的
  文件，接口会返回 `update_available=false`（`reason=no_file_for_platform`），客户端会
  误报"已是最新"。本机行为只是跳转下载页，不需要 `files`。
- 响应字段：`update_available` / `force` / `latest_version` / `min_supported_version` / `release.notes_md` / `files[].stable_url`
  （契约见发布站仓库 `docs/api-contract.md` 的「更新交付」一节）。
- 有新版 → `shell.openExternal` 打开 `http://softwaredownload.yjjy.sjq.sh/apps/deepseek-harness-dsh`；
  `force=true` 时弹「必须更新」（前往下载 / 退出）。托盘菜单另有「检查更新…」手动入口。
- 失败（无 DNS、超时、非 200、非 JSON）只写 `~/.dsh-desktop.log`，不阻塞启动、不影响服务。
- 配置：`start-web.sh` 导出 `DSH_UPDATE_API` / `DSH_UPDATE_PAGE` / `DSH_UPDATE_INTERVAL_MS`，
  `DSH_UPDATE_ENABLED=0` 关闭、`DSH_UPDATE_AUTO_OPEN=0` 改为弹窗询问。
- 版本比较用发布站的实现（去掉开头 `v`、忽略 `+build`、core 数字段逐段比较），
  因此包构建戳 `YYYYMMDD.HHMM` 可直接作为版本号。

## 5. 配置分层（profile patch 三段式）

`~/.dsh/profiles/web/cordis.patch.yml` 固定三段，工具只改标记块内字节：

```yaml
# ==== MANAGED:DEFAULT-OFF (generated) ====
- id: dsh-market
  disabled: true            # 默认关，操作员可在下面用户区覆盖
# ==== /MANAGED:DEFAULT-OFF ====

... 用户区：工具只读，绝不删除或移动 ...

# ==== MANAGED:ENFORCED (generated) ====
- id: ga-controller
  disabled: false           # enforced 组件：位于末尾，覆盖用户区
# ==== /MANAGED:ENFORCED ====
```

规则：

- `policy.defaultEnabled: false` → 只写 DEFAULT-OFF 块；用户启用后不会被下次 apply 覆盖。
- `policy.enforced: true` → 只写 ENFORCED 块；用户无法关闭，但工具不删用户的行。
- `layerOrder` / `last` → 只决定 GENERATED 块内 bundles 顺序（ga-controller 排最后）。
- 块外内容（操作员手写、历史遗留）一律保留；只提示可疑行，不自动删除。

补充（实测确认的 DSH 语义）：

- 用户区要**启用**一个默认关的插件，必须显式写 `disabled: false`；只写 `- id: x`（不带
  `disabled`）不会覆盖 DEFAULT-OFF 块，插件仍然不加载。
- `policy.enforced: true` 的插件由 ENFORCED 块（位于文件末尾）保证启用；用户在用户区
  写 `disabled: true` 不会生效，`maintain-profile.mjs` 只打印冲突提示、不删除用户行。
- `manifest.json` 已升到 format 3，每个组件带 `policy: { defaultEnabled, enforced }`，
  `component.json` 同样写入 policy；旧 `disabled` / `alwaysLast` 字段保留兼容。

## 6. 兼容性与版本策略

- 两层版本：`distribution.version`（整批）+ 组件自身 `version`（semver）。
- 组件"是否需要更新"按自身版本比较；`lockstep: true` 时改为整批替换。
- apply 前用目标 `dshVersion` 校验每个组件的 `requires.dsh`，不满足即失败并列出冲突，
  不落盘。
- 不允许降级：`distribution.version` 低于本机已装且未显式 `--allow-downgrade` 时拒绝。
- `minInstalledVersion`：跨不兼容代时要求先装中间分发版本。

## 7. 与当前实现的差异（落地清单）

| 项 | 现状（format 2） | 目标（v5） |
|---|---|---|
| 清单 | `manifest.json`，无 `policy`/`requires` | `distribution.json` format 3 |
| 本体 | 一个 body 组件（含 app/node/scripts/shell/tools） | 拆 `core`/`shell`/`scripts`/`tools` |
| 浏览器 | 携带 deb、安装时询问升级 | 不携带，只探测系统浏览器 |
| 在线更新 | `installer --server`、`latest.json`、updater 网络逻辑、强制更新窗口 | 全部删除，只保留本地介质 apply |
| 升级 | 逐组件安装，无事务 | journal + generation + 回滚 + resume + 锁 + 磁盘预检 |
| 状态 | `installed.json` + `.installed-version` + 目录三处 | `$DSH_DEST/.state/state.json` 唯一权威 |
| 配置 | seed 重写 + 维护脚本删行 | 三段式 managed 块 + 用户区只读 |
| 旧布局 | 告警 | 拒绝并提示重装 |
| 介质 | 单整包 tar.gz | 目录 + `install.sh` + `SHA256SUMS` |

## 8. 验收用例

1. 新装：空 HOME + 沙箱 DEST，`./install.sh` 后 core/shell/scripts/tools/13 插件齐全，
   服务可启动，日志无 `did not activate`。
2. 只升插件：仅替换目标插件组件，其余组件目录 mtime 不变。
3. 只升 core：插件树保留，`@deepseek-ai` 软链重建，profile 软链仍有效。
4. 强制启用：profile 写 `- id: ga-controller / disabled: true`，apply 后 ENFORCED 块覆盖，
   插件仍加载。
5. 默认关可覆盖：操作员启用 dshmarket 后再 apply，不被改回 disabled。
6. 中断恢复：apply 中途 kill，再次执行可 resume 或回滚到原 generation。
7. 回滚：`rollback --to <gen>` 后版本与功能恢复。
8. 介质自检：篡改任一组件字节，`./install.sh` 拒绝执行。
9. 无网络：断网全流程不受影响（无外部连接）。
10. 浏览器：只有 deepin 浏览器时 MCP 可用；都无时 doctor 报 WARN。

## 9. 已废弃文档

- `docs/unit-split.md`：两单元（body + plugins）方案，已被本文取代。
- `docs/test-unit-split.sh`、`docs/test-upgrade-units.sh`：针对旧两单元布局，待替换为
  `test-components.sh`。

## 10. 实现进度

| 阶段 | 内容 | 状态 |
|---|---|---|
| P0 | `install.sh` 介质自检（SHA256SUMS）+ `installer apply`/`--dry-run` + flock | 已完成 |
| P1a | generation + journal + 备份/回滚 + resume + `rollback` 命令 | 已完成 |
| P1b | `policy` 字段 + DEFAULT-OFF managed 块（置顶、用户区只读）；强制启用改由 home patch 层（`~/.dsh/cordis.patch.yml`）保证 | 已完成 |
| P1c | 纯离线：删 `--server`/`curl`；桌面壳删 updater/preload/forced/progress 与「检查更新」 | 已完成 |
| P2 | body 拆成 `core`(0) / `tools`(1) / `scripts`(2) / `shell`(3)；scripts 版本取内容哈希；installer 以 installed.json 为权威并清理清单外条目 | 已完成 |
| P3 | `requires` 安装期兼容校验（dsh 比 major.minor、core 精确匹配）；清单改名 `distribution.json`（`manifest.json` 兼容别名） | 已完成（suma 回归：冲突写盘前拒绝、升级 generation 9→10） |

组件版本约定：

  - `core` / `tools` / `shell` = 分发版本（重建即刷新）；
  - `scripts` = 脚本内容哈希（前 12 位），只改脚本时不重下本体；
  - 插件 = 包自身 semver。


## 11. 验收记录

2026-10-30 在 UOS 测试机（suma）完成一轮完整验收，基线包 20261029.0500：

| 用例 | 结果 |
|---|---|
| 空 DEST 全新安装（17 组件，沙箱路径） | rc=0、generation 2、status 全部已安装、verify ok、doctor PASS 22 / WARN 4 / FAIL 0 |
| 增量升级 0500→0510 | core/tools/shell 升级、scripts 按内容哈希跳过、13 插件跳过；generation 3、pp.bak-2 保留 |
| installer rollback 2 | estored=1、generation 回到 2、.installed-version 回到 0500 |
| 失败注入（body 已升级后 dshmarket sha 不符） | rc=1、回滚本次事务 → 恢复 2 个组件、generation 不变、无残留 .bak-* |
| 介质篡改（组件包追加 1 字节） | install.sh 介质自检失败并拒绝安装 |
| requires 冲突（插件要求 dsh 0.3.0） | 写盘前报错、generation 不变 |
| 正式安装（/deepseek-harness，基线包） | 17 组件已安装、generation 10、页面 200/150460B、ga=1、dshmarket=0、doctor PASS 23 / WARN 3 / FAIL 0 |

### 构建方式（只用 suma，不依赖 Windows）

`/home/uos/uosbuild` 里已经有物化好的 `app/`（编译后的 `node_modules`）与 `plugins-build/`，
所以**只改 DSH 源码但不上 Windows 时**也可以直接出包：

  1. 若改的是某个 DSH 包的行为（例如 `dsh-plugin-manager` 的 `listBundles` 过滤），
     对物化树里编译产物打等价补丁：
     `app/node_modules/@deepseek-ai/<pkg>/lib/*.js`（改前先备份，`node --check` 校验）；
     源码改动应已在仓库提交里，Windows 重建时以源码为准、行为一致。
  2. ./make-dist.sh —— 只重打组件 tar 与清单（约 4 分钟）。分发版本默认取构建时的 UTC
     时间戳；DSH_BUILD_VERSION 一般不要手动指定，指定了过期日期会让人误以为拿到了旧包
     （make-dist 现在会在日期非今天时告警）。
  3. 只有改依赖/插件版本时才需要 `./build-all.sh`（重新物化，约 8–10 分钟）。

20261127.1015 即按此路径产出：Plugin 页卡片隐藏 ga-controller 的过滤逻辑直接打在
物化树的 `dsh-plugin-manager/lib/index.js` 上，未重新编译整个仓库。