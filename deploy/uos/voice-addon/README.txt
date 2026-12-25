DeepSeek Harness 语音输入离线附加包（UOS）使用说明
================================================================
适用 DSH：0.3.0-rc.5（严格版本匹配；不匹配时安装脚本拒绝安装）
文件名：dsh-uos-voice-input-0.3.0-rc.5.tar.gz
sha256：见同目录的 dsh-uos-voice-input-0.3.0-rc.5.tar.gz.sha256
（校验命令：sha256sum -c dsh-uos-voice-input-0.3.0-rc.5.tar.gz.sha256）

一、这个包是什么
----------------------------------------------------------------
主 DSH 离线包不再携带语音输入相关的 npm 包（约 34MB，最大的是本地
SenseVoice 的 sherpa-onnx 运行库 32MB）。语音输入改为本附加包单独安装，
这样主包每次版本升级不必再带着语音依赖。

本附加包同时携带：
  1) 语音输入程序（8 个 npm 包，约 11MB 压缩后的大小）；
  2) 默认的本地 SenseVoice int8 识别模型（约 241MB，具体见第六节）。
安装后在当前 UOS 20 上也能直接使用本地识别（复用已有的
/var/tmp/dsh-node/bin/node-glibc + /var/tmp/dsh-glibc，不再需要下载模型）；
云端 DeepSeek ASR 仍可用，登录 DeepSeek 账号或配置 API Key 即可。

二、安装前条件
----------------------------------------------------------------
1. 已安装主 DSH 离线包（默认 /deepseek-harness），并且至少启动过一次，
   让主安装器播种好 profile：/home/<用户>/.dsh/profiles/web/package.json。
2. 主包 tools 组件已安装（提供 /var/tmp/dsh-node/bin/node-glibc 与
   /var/tmp/dsh-glibc，内含 glibc 2.36 + libstdc++.so.6，供 SenseVoice 使用）。
3. 本附加包与当前 DSH 版本一致（0.3.0-rc.5）。
4. 用 sudo 运行；默认目标用户取 SUDO_USER。如果环境变量被清理或需要指定：
   DSH_USER=<目标用户>      目标桌面用户（默认 sudo 调用者）
   DSH_HOME=<路径>          DSH 数据目录（默认 /home/<目标用户>/.dsh）
   DSH_DEST=<路径>          主安装目录（默认 /deepseek-harness）
   示例：sudo env DSH_USER=uos HOME=/home/uos ./install.sh

三、安装步骤
----------------------------------------------------------------
在放有附加包的目录（或 U 盘）执行：

  cd <附加包所在目录>
  tar xzf dsh-uos-voice-input-0.3.0-rc.5.tar.gz
  cd dsh-uos-voice-input-0.3.0-rc.5

  # 可选：校验文件完整性（回到 tar.gz 所在目录执行）
  sha256sum -c dsh-uos-voice-input-0.3.0-rc.5.tar.gz.sha256

  sudo ./install.sh

成功时输出类似：
  语音输入附加包文件已安装（DSH 0.3.0-rc.5，payload 留在 /deepseek-harness/voice-input）
  本地 SenseVoice int8 模型已安装：/home/<用户>/.dsh/speech-to-text/sensevoice/models
  [voice-addon] web profile 已启用 Voice Input bundle
  完成。请重启桌面壳...

然后重启桌面壳（或退出后从桌面入口重新打开 DeepSeek Harness）。
首次录音时按系统提示允许麦克风权限（Electron 已允许本机 DSH 页面使用麦克风）。

四、安装脚本具体做什么
----------------------------------------------------------------
1. 校验版本：当前 /deepseek-harness/app/node_modules/@deepseek-ai/dsh/package.json
   的 version 必须等于附加包内的语音包版本（0.3.0-rc.5），否则拒绝安装。
2. 把程序 payload 持久保存到 /deepseek-harness/voice-input/payload，并写
   /deepseek-harness/voice-input/version = 0.3.0-rc.5。
3. 把以下 8 个程序包复制到 /deepseek-harness/app/node_modules：
   - @deepseek-ai/dsh-experimental-voice-input-bundle
   - @deepseek-ai/dsh-experimental-client-ui-voice-input
   - @deepseek-ai/dsh-experimental-speech-to-text
   - @deepseek-ai/dsh-experimental-speech-to-text-sensevoice
   - @deepseek-ai/dsh-experimental-api-speech-to-text
   - @deepseek-ai/dsh-speech-to-text-deepseek
   - sherpa-onnx-node
   - sherpa-onnx-linux-x64
   （其中 SenseVoice 的 lib/index.js 在构建时打了小补丁：worker 改走
    DSH_NODE_GLIBC 的 node-glibc，以加载要求 glibc 2.32/libstdc++ 的原生库。）
4. 把随包的 int8 模型放进目标用户的模型缓存：
   $DSH_HOME/speech-to-text/sensevoice/models/sensevoice-onnx/
       model.int8.onnx, tokens.txt
   $DSH_HOME/speech-to-text/sensevoice/models/silero/silero_vad.onnx
   （路径与官方"下载并准备"使用的缓存路径一致；无需联网。）
5. 在目标用户 web profile 的 package.json 的 dsh.profile.bundles 中追加：
   @deepseek-ai/dsh-experimental-voice-input-bundle
   （已存在则跳过，脚本可重复运行，幂等。）
安装脚本不需要联网。它只改主安装目录、DSH_HOME 模型缓存和 web profile。

五、识别来源
----------------------------------------------------------------
1. 云端 DeepSeek API（有 DeepSeek 账号/API Key 时优先，无需模型）
   - 登录 DeepSeek 账号，或在 DSH 设置中配置 DeepSeek API Key；
   - DSH 调用 /v1/tools/asr；账号登录优先于 API Key；未登录/未配置时显示
     sign-in-required。使用云端时不会用本地模型。
2. 本地 SenseVoice（已随本附加包准备，可完全离线）
   - 模型：SenseVoiceSmall ONNX（INT8）+ Silero VAD + tokens，已在缓存中；
   - CPU 推理（sherpa-onnx，默认 2 线程，不需要 GPU）；
   - 附加包安装的程序已按 DSH_NODE_GLIBC 使用 node-glibc（glibc 2.36）+
     /var/tmp/dsh-glibc 中的 Debian 12 libstdc++.so.6，满足 sherpa-onnx 的
     GLIBC_2.32 / GLIBCXX_3.4.29 要求；不改变宿主 DSH 本体使用的 glibc。

六、为什么附加包约 230MB，而界面提示约 1GB？
----------------------------------------------------------------
本附加包默认只带 INT8 模型（推荐，体积较小）：
    model.int8.onnx   239,233,841 字节（228.2 MiB）
    tokens.txt            315,894 字节
    silero_vad.onnx     1,807,522 字节
    合计约 241.4MB（230.2 MiB），压缩后约 230MB 级。
   另有 8 个语音程序包约 34MB 未压缩。
FP32 模型未随附加包提供（如需要可另行准备）：
    model.onnx        937,617,178 字节（894.2 MiB）
    tokens + VAD        约 2.1MB
    合计约 939.7MB（896.2 MiB）
界面上的"建议预留约 1 GB，包含模型、运行时和下载缓存"来自
setupEstimate（int8=1,000,000,000 字节；fp32=2,000,000,000 字节），
是磁盘/内存预留估算（含内存占用与下载临时空间），不是实际下载大小。
默认 int8 实际文件约 230 MiB。若 int8 与 fp32 都下载过，缓存合计约
1.18GB，看起来才是"1G多"。

七、升级、关闭与恢复
----------------------------------------------------------------
- 主包升级（DSH 版本不变，如 0.3.0-rc.5 内换新构建）：主包会替换 app/，
  installer.sh 会在 seed-profile 前从 /deepseek-harness/voice-input/payload
  自动复制回这 8 个程序包（版本匹配时），保留 profile 里的 Voice Input。
  模型在 $DSH_HOME/speech-to-text/sensevoice/models 不受主包替换影响。
  已实测强制重装 core 后日志出现「已恢复语音输入附加包（0.3.0-rc.5）」。
- DSH 升级到新的版本：安装器发现 /deepseek-harness/voice-input/version
  与新的 DSH 版本不同，会提示「版本不一致，未恢复」；请使用与新 DSH 版本
  匹配的新语音输入附加包，再运行它的 install.sh。
- 不想使用时：Web 左侧「插件」→ Voice Input / 语音输入 → 关闭。
  关闭后主包再次升级不会自动把它打开（虽然附加包文件仍在，可随时重新开启）。
- 如果手动删除了 /deepseek-harness/voice-input/payload，主包升级不会恢复
  语音输入，需要重新安装本附加包。

八、检查安装是否成功
----------------------------------------------------------------
  /deepseek-harness/node/bin/node -e \
    "console.log(require('/home/uos/.dsh/profiles/web/package.json').dsh.profile.bundles.includes('@deepseek-ai/dsh-experimental-voice-input-bundle'))"
  # 输出 true 即已启用
  ls /deepseek-harness/app/node_modules/@deepseek-ai/dsh-experimental-voice-input-bundle/package.json
  ls /deepseek-harness/voice-input/version
  ls -l /home/uos/.dsh/speech-to-text/sensevoice/models/sensevoice-onnx/model.int8.onnx
  ls -l /home/uos/.dsh/speech-to-text/sensevoice/models/silero/silero_vad.onnx
  grep -c DSH_NODE_GLIBC /deepseek-harness/app/node_modules/@deepseek-ai/dsh-experimental-speech-to-text-sensevoice/lib/index.js
  ls -l /var/tmp/dsh-node/bin/node-glibc /var/tmp/dsh-glibc/libstdc++.so.6
重启后在 Web 输入框工具栏出现麦克风「开始录音」按钮；点击即可录音/转写。

九、常见问题
----------------------------------------------------------------
- 报「版本不匹配：当前 DSH x，语音输入附加包 y」：拿错附加包版本，请用与
  当前 DSH 匹配的附加包。
- 提示「尚未找到 web profile」：主包还没启动/播种过；先启动一次主 DSH
  （或运行主安装器），再运行本脚本。
- 看不到麦克风：确认已重启桌面壳（不是只关窗口——托盘退出后再打开），
  并在插件页确认 Voice Input 为开启；再看插件详情里的识别服务状态
  （未登录/没有 API Key 会提示需要登录或配置，此时可选择本地 SenseVoice）。
- 本地 SenseVoice 准备状态提示缺少模型：检查上面的模型文件是否在
  /home/<用户>/.dsh/speech-to-text/sensevoice/models 下，权限是否归目标用户；
  重新运行附加包的 install.sh 可恢复。
- 麦克风录音无权限：在系统设置允许 Electron/DeepSeek Harness 使用麦克风；
  Electron 只授权本机 DSH 页面。
- 安装后把语音关了，下次升级会自己开吗：不会；关闭状态会随 profile 保留。
================================================================
