================================================================
DeepSeek Harness - UOS 离线部署（组件分发）
================================================================
dsh 0.3.0-rc.5 · Node.js 24.24.0 (linux-x64) · Electron 桌面壳
================================================================

一、这是什么
================================================================
一个**纯离线**的组件化部署介质。没有更新服务器，没有网络下载：把整个
`dsh-offline-<版本>/` 目录拷到 U 盘/共享目录，插到目标机，运行 `install.sh`
即可完成全新安装或升级。

主体三部分：
  - 本体：dsh 应用树 + Node 运行时，装在 /deepseek-harness/app、/deepseek-harness/node
  - 桌面壳：Electron 托盘 + 主窗口，装在 /var/tmp/dsh-electron
  - 插件：每个插件一棵自包含依赖树，装在 /deepseek-harness/plugins/<包名>

二、介质目录
================================================================
  install.sh          安装入口：先做介质自检（SHA256SUMS），再交给 installer
  installer.sh        统一管理：apply / status / verify / rollback / remove / seed / doctor
  README.txt          本文件（安装、参数与日常运维说明）
  distribution.json   组件清单（format 3：版本、sha256、policy、requires；manifest.json 为兼容别名）
  SHA256SUMS          介质完整性清单（组件 + 清单 + VERSION + README）
  VERSION             分发版本（YYYYMMDD.HHMM）
  components/         每个组件一个 tar.gz（本体 + 每个插件各一个）

三、安装 / 升级（同一个入口）
================================================================
  # 全新安装或升级：自动判定
  sudo ./install.sh

  # 只看计划，不动磁盘
  sudo ./install.sh --dry-run

  # 非交互
  sudo ./install.sh --yes

安装参数（install.sh 把参数原样交给 installer.sh apply）：
  --dry-run          只打印安装/升级计划，不改动磁盘，不需要 root
  --yes, -y          非交互（脚本/批量部署）
  --no-seed          安装后不重播 profile（调试用，一般不需要）
  --dist DIR         指定离线介质目录（默认 install.sh 所在目录）
  --help, -h         查看 installer.sh 的完整用法
  注意：请在介质目录内执行，或直接写介质目录的绝对路径；例如
  sudo /path/to/dsh-uos-dist-xxxx/install.sh

高级命令（介质或已安装目录里的 installer.sh，等价于 install.sh 的后续步骤）：
  sudo ./installer.sh apply                     自动判定全新安装或升级（install.sh 使用）
  sudo ./installer.sh install all               全新安装（本体 + 全部插件）
  sudo ./installer.sh install body              只安装本体（core/tools/scripts/shell）
  sudo ./installer.sh install <插件名>          只安装/重装一个插件
  sudo ./installer.sh upgrade [all|<组件>...]   按组件清单升级版本不同的组件
  sudo ./installer.sh remove <插件名>...        卸载插件（默认禁用块与 profile 同步清理）
  sudo ./installer.sh seed                      只重播 profile（不安装组件）
  sudo ./installer.sh rollback [<generation>]   回退到上一代备份
  ./installer.sh status [--json]                查看已装组件 vs 清单（只读）
  ./installer.sh list                           查看清单内容（只读）
  ./installer.sh verify                         组件目录/软链/宿主包链接自检（只读）
  ./installer.sh doctor                         调用已安装的 doctor.sh 自检
  通用选项：--dist DIR（分发目录）、--dry-run、--yes/-y、--no-seed、--json

环境变量（可选；sudo 默认清理环境，需用 sudo -E env ... 或 sudo env ... 传入）：
  DSH_USER=uos             目标桌面用户（默认 sudo 调用者 SUDO_USER）；决定 profile 与桌面入口归属
  DSH_HOME=/home/uos/.dsh  DSH 数据目录（默认目标用户的 ~/.dsh）
  DSH_DEST=/deepseek-harness  安装根目录（core/app、plugins、plugins 数据）
  DSH_DESKTOP=1            是否安装桌面壳/启动器；0=跳过（无桌面/服务器环境）
  DSH_NODE_DIR=/var/tmp/dsh-node       Node 运行时副本目录
  DSH_GLIBC_DIR=/var/tmp/dsh-glibc     兼容 glibc 目录
  DSH_ELECTRON_DIR=/var/tmp/dsh-electron  Electron 壳目录
  DSH_CHROME_PATH=...      渲染/MCP 用系统浏览器路径（默认按 360 企业版优先探测）
  DSH_UPDATE_ENABLED=0 / DSH_UPDATE_AUTO_OPEN=0 / DSH_UPDATE_INTERVAL_MS=... 桌面壳更新检查
  示例：sudo env DSH_USER=uos DSH_DESKTOP=0 ./install.sh --yes

installer 的行为（组件分发 + 事务）：
  1. 介质自检（SHA256SUMS），失败即中止；
  2. 对比本机已安装组件与清单，打印计划（安装 / 升级 / 跳过）；
  3. 获取安装锁（flock），防止桌面壳与人工同时操作；
  4. 逐个组件：升级前把旧目录挪到 <目标>.bak-<generation>，再解包新版本；
  5. 全部成功后 generation+1、保留最近两代备份；任一步失败自动按 journal
     逆序回滚，本机保持升级前的状态；
  6. 重播 profile（插件清单、默认禁用/强制启用块），并把 manifest 留存在
     /deepseek-harness/manifest.json。

常用命令：
  /deepseek-harness/installer.sh status [--json]   本机组件 vs 清单
  /deepseek-harness/installer.sh verify            目录/软链/宿主包链接自检
  /deepseek-harness/installer.sh rollback [<gen>]  回退到上一代（默认最近备份）
  /deepseek-harness/installer.sh remove <插件名>   卸载插件
  /deepseek-harness/installer.sh seed              只重播 profile
  /deepseek-harness/installer.sh doctor            调用部署自检

升级 = 换介质后重新运行 install.sh；桌面壳不提供任何升级入口，只负责界面和
守护服务进程。

四、企业管控插件（dsh-ga-controller）
================================================================
dsh-ga-controller 是强制启用的企业管控插件：

  - 每次安装/升级、每次桌面壳启动都会确保它处于启用状态；
  - 桌面壳运行期间每 60 秒复查一次，被手工关掉会自动恢复；
  - 强制启用由 home patch 层（`~/.dsh/cordis.patch.yml`）里的 managed 块实现：该层
    高于 profile patch，profile 里写多少 disabled: true 都无效；而设置页只写 profile
    patch，所以它保存的配置（例如第三方模型）不会被覆盖；
  - 它在 Settings → 插件清单中通过 DSH_HIDDEN_PLUGIN_MODULES 隐藏（仍正常加载）。
  - 备份管控上报的 dshVersion / clientVersion 是完整版本串：DSH 版本 + 分发
    版本，例如 0.3.0-rc.5-20261225.0526。DSH 版本取自 getDshRuntimeVersion()，
    分发版本取自 /deepseek-harness/.installed-version 的 version 字段（可用
    环境变量 DSH_DIST_VERSION 覆盖构建号）；接管方设备列表显示这个完整字符串。

五、自动检测更新（内网发布站）
================================================================
桌面壳启动后会向内网发布站查询是否有新版本（之后每 6 小时复查一次）：

  发布站    http://softwaredownload.yjjy.sjq.sh
  应用页    http://softwaredownload.yjjy.sjq.sh/apps/deepseek-harness-dsh
  检查接口  /api/apps/deepseek-harness-dsh/update?current_version=<版本>

行为：
  - 有新版（update_available=true）→ 自动在系统浏览器打开下载页，托盘菜单也提供"检查更新…"；
  - 服务端标记 force=true（当前版本低于最低支持版本）→ 弹出"必须更新"提示（前往下载 / 退出）；
  - 已是最新 / 网络不可达 / 响应异常 → 只写日志（~/.dsh-desktop.log），不影响使用。

配置（start-web.sh 与 desktop.sh 都会导出）：
  DSH_UPDATE_ENABLED=0        关闭自动检查
  DSH_UPDATE_AUTO_OPEN=0      不自动跳转，改为弹窗询问
  DSH_UPDATE_INTERVAL_MS=...  检查间隔，默认 21600000（6 小时）
新版地址（softwaredownload 发布站）已强制写入启动脚本；旧环境里残留的
DSH_UPDATE_API / DSH_UPDATE_URL 不再生效。确需测试覆盖时，在桌面壳启动前设置
DSH_UPDATE_API_OVERRIDE / DSH_UPDATE_PAGE_OVERRIDE（不读旧变量名）。

版本号取自安装树顶层 .installed-version 的 version 字段，即包构建戳（如 20261127.0630）；
发布站按同样格式比较，所以"日期.时间"形式的构建戳天然大于旧版本。
从低版本升级：旧版桌面壳的更新逻辑用 $DEST/update.json（默认 autoupdate.kxzd.sjq.sh
的 latest.json），且老进程不重启会继续按旧接口轮询。新版安装器在升级桌面壳前会
自动停止正在运行的旧壳，并在成功后把旧 update.json 改名为 update.json.retired-<代>；
从桌面入口重新打开后，客户端只访问本节的 softwaredownload 发布站 API。
六、profile 配置（自动管理）
================================================================
~/.dsh/profiles/web/cordis.patch.yml 由安装器维护三段：

  # >>> dsh-offline: default-disabled plugins   ← 默认关的插件（置顶，可被覆盖）
  # (用户区：操作员手写内容，工具只读、不删不改)
  # >>> dsh-offline: enforced plugins           ← 强制启用（置底，覆盖用户区）

要点：
  - 想启用一个默认关的插件（如 dshmarket），在用户区写
        - id: dsh-market
          disabled: false
    只写 `- id: dsh-market` 不够（不会覆盖默认禁用）。
  - 强制启用的插件（如 ga-controller）无法通过 profile 关闭；写了
    `disabled: true` 也只会得到一条提示，仍保持启用。
  - 每次安装/升级/`seed` 只重写这两个标记块内部的字节，用户区内容原样保留。

七、系统浏览器
================================================================
界面是 Electron 壳，不随包携带或升级浏览器 deb。MCP / 浏览器类插件会"拉起"
浏览器，固定优先使用 **360 企业浏览器**（Chrome/108，chrome-devtools-mcp-108
fork 的适配内核）；安装时按下面的顺序探测，并写进 start-web.sh 的
DSH_CHROME_PATH：

  $DSH_CHROME_PATH → /usr/bin/browser360ent-cn-stable（360）
  → /usr/bin/browser（deepin）→ /usr/bin/chromium → /usr/bin/google-chrome

都找不到时安装继续，doctor 报 WARN，MCP/浏览器类插件不可用。
已有安装若升级前 start-web.sh 里默认值不是 360，重装 scripts 组件即可重新探测。
univer 的截图/PDF 渲染固定使用 puppeteer-core 25.11.0（与 chrome-devtools-mcp-108
fork 同版本），离线构建时会对它打一个 Chrome<111 的 TargetFilter 兼容补丁：
360（内核 108-110）上移除 Target.setAutoAttach 的 filter，页面 target 才能正常
attach；现代浏览器（>=111）保持原行为。补丁在构建期完成，运行时无需额外设置。
univer-office 已改用上游官方包 dsh-univer-office@0.8.2（不再使用 @yezack fork）。
离线构建时对它保留旧 fork 的三项部署兼容修正：Gateway / Unit Content Worker
接回 UNIVER_NODE_BINARY（UOS 20 走 node-glibc）；浮窗上限从上游默认的 3 调回 1；
审阅卡片只默认展开最新回合的最新文件（其余卡片折叠、不挂 iframe；历史回合/折叠时
上游 0.8.2 本身也会释放 Viewer），避免一次会话编辑多个文件时同时加载多个 Univer 实例。

八、桌面壳
================================================================
  /deepseek-harness/desktop.sh                    启动壳（会自动拉起服务）
  /var/tmp/dsh-electron/app/                      壳代码
  ~/.local/share/applications/dsh-desktop.desktop 桌面入口
  ~/.dsh-desktop.log                              壳日志

托盘菜单：打开 Agent / 在浏览器打开 / 重启服务 / 当前版本 / 退出。
关闭窗口只是隐藏到托盘；退出托盘菜单会结束整个服务进程组。

九、局域网访问
================================================================
  sudo /deepseek-harness/enable-lan.sh     加 DNAT 转发（root）
非回环访问由 dsh-remote-mobile 的配对网关接管，见 start-web.sh 打印的 LAN 地址。

十、兼容运行时
================================================================
宿主 glibc 偏旧（UOS 20 为 2.28）时，univer 等插件的原生绑定通过项目级兼容
运行时加载：
  /var/tmp/dsh-glibc/                 Debian 12 的 glibc 2.36
  /var/tmp/dsh-node/bin/node-glibc    带兼容运行时的 node wrapper
doctor 第 8 项会用 node-glibc 实测 univer 两个绑定是否可加载。

十一、自检与排障
================================================================
  /deepseek-harness/doctor.sh                部署自检（PASS/WARN/FAIL）
  /deepseek-harness/collect-logs.sh          一键打包诊断信息
  /deepseek-harness/installer.sh verify      组件目录/软链/宿主包链接
  journal 残留：/deepseek-harness/.state/journal（下次 apply 会自动续做/回滚）
  备份目录：/deepseek-harness/app.bak-<gen>、/deepseek-harness/plugins/<包名>.bak-<gen>

常见现象：
  doctor 出现 FAIL        → 按提示处理，或 collect-logs.sh 打包日志；
  介质校验失败            → 拷贝损坏，重新复制介质（不要跳过）；
  "另一个安装/升级进程"    → 等桌面壳/另一个终端结束，或确认无进程后重试。

十二、离线环境注意事项
================================================================
  - dshmarket 的"从市场安装新插件"、部分插件的"检查更新"需要 npm registry，
    离线不可用；已预装的插件功能不受影响。
  - 本介质不包含任何更新服务器配置（update.json / latest.json 均不再使用）。

十三、语音输入（独立离线附加包，主包不再携带）
================================================================
  DSH 0.3.0 自带可选插件 Voice Input（@deepseek-ai/dsh-experimental-voice-input-bundle），
  但主包为了不在每次升级时携带约 34MB 的语音依赖（sherpa-onnx 等），不再
  包含它。需要语音输入时，另行安装同版本的语音输入离线附加包：
      dsh-uos-voice-input-0.3.0-rc.5.tar.gz
      tar xzf dsh-uos-voice-input-0.3.0-rc.5.tar.gz
      cd dsh-uos-voice-input-0.3.0-rc.5 && sudo ./install.sh
  附加包把语音输入相关包安装到 /deepseek-harness/app/node_modules，并在
  /deepseek-harness/voice-input/payload 留一份持久副本；之后主包升级只要 DSH
  版本没变，installer 会自动恢复。DSH 升到新版本时请使用同版本的新附加包。
  安装后重启桌面壳；不用时可在 Web 左侧「插件」→ Voice Input / 语音输入 关闭。

    附加包含程序（8 个 npm 包）和默认的本地 SenseVoice INT8 模型（约 241MB
    未压缩；不需要再联网下载；不含 FP32 的 896MB 参考权重）。安装脚本把模型
    放到目标用户的 $DSH_HOME/speech-to-text/sensevoice/models/。
    SenseVoice worker 复用主包 tools 组件提供的 node-glibc（DSH_NODE_GLIBC）+
    /var/tmp/dsh-glibc（glibc 2.36 + libstdc++.so.6）；主包 tools 里的
    glibc236.tar.gz 已含 Debian 12 libstdc++6，宿主 DSH 本体不受影响。

    识别来源：
      1. 识别走云端 DeepSeek API：登录 DeepSeek 账号或在 DSH 设置里配置
         DeepSeek API key（/v1/tools/asr），无需本地算力；
      2. 本地 SenseVoice：模型已随附加包准备，可完全离线；CPU 推理（sherpa-onnx，
         默认 2 线程，不需要 GPU）。界面提示"建议预留约 1GB"是磁盘/内存估算，
         INT8 实际文件约 241MB；FP32 模型约 940MB 另计。
    Electron 已配置本机页面麦克风授权，首次录音时仍按系统提示授权。

================================================================
