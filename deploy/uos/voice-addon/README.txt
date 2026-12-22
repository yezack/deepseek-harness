DeepSeek Harness 语音输入离线附加包（UOS）使用说明
================================================================
适用 DSH：0.3.0-rc.4（严格版本匹配；不匹配时安装脚本拒绝安装）
文件名：dsh-uos-voice-input-0.3.0-rc.4.tar.gz
sha256：见同目录的 dsh-uos-voice-input-0.3.0-rc.4.tar.gz.sha256
（校验命令：sha256sum -c dsh-uos-voice-input-0.3.0-rc.4.tar.gz.sha256）

一、这个包解决什么问题
----------------------------------------------------------------
主 DSH 离线包不再携带语音输入相关的 npm 包（约 34MB，最大的是本地
SenseVoice 的 sherpa-onnx 运行库 32MB）。语音输入改为本附加包单独安装，
这样主包每次版本升级不必再带着语音依赖，保持轻量。

未安装本附加包时：主包默认不启用语音输入；profile 里如果残留旧的语音
bundle，播种时会自动清掉，不影响普通文本输入。
安装本附加包后：语音输入（Voice Input）启用，Web 界面出现麦克风入口。

二、安装前条件
----------------------------------------------------------------
1. 已安装主 DSH 离线包（默认 /deepseek-harness），并且至少启动过一次，
   让主安装器播种好 profile：/home/<用户>/.dsh/profiles/web/package.json。
2. 本附加包与当前 DSH 版本一致（0.3.0-rc.4）。
3. 用 sudo 运行；默认目标用户取 SUDO_USER。如果环境变量被清理或需要指定：
   DSH_USER=<目标用户>      目标桌面用户（默认 sudo 调用者）
   DSH_HOME=<路径>          DSH 数据目录（默认 /home/<目标用户>/.dsh）
   DSH_DEST=<路径>          主安装目录（默认 /deepseek-harness）
   示例：sudo env DSH_USER=uos HOME=/home/uos ./install.sh

三、安装步骤
----------------------------------------------------------------
在放有附加包的目录（或 U 盘）执行：

  cd <附加包所在目录>
  tar xzf dsh-uos-voice-input-0.3.0-rc.4.tar.gz
  cd dsh-uos-voice-input-0.3.0-rc.4

  # 可选：校验文件完整性
  (先回到 tar.gz 所在目录再执行：sha256sum -c dsh-uos-voice-input-0.3.0-rc.4.tar.gz.sha256)

  sudo ./install.sh

成功时输出类似：
  语音输入附加包文件已安装（DSH 0.3.0-rc.4，payload 留在 /deepseek-harness/voice-input）
  [voice-addon] web profile 已启用 Voice Input bundle
  完成。请重启桌面壳...

然后重启桌面壳（或退出后从桌面入口重新打开 DeepSeek Harness）。
首次录音时按系统提示允许麦克风权限（Electron 已允许本机 DSH 页面使用麦克风）。

四、安装脚本具体做什么
----------------------------------------------------------------
1. 校验版本：当前 /deepseek-harness/app/node_modules/@deepseek-ai/dsh/package.json
   的 version 必须等于附加包内的语音包版本（0.3.0-rc.4），否则拒绝安装。
2. 把 payload 持久保存到 /deepseek-harness/voice-input/payload，并写
   /deepseek-harness/voice-input/version = 0.3.0-rc.4。
3. 把以下 8 个包复制到 /deepseek-harness/app/node_modules：
   - @deepseek-ai/dsh-experimental-voice-input-bundle
   - @deepseek-ai/dsh-experimental-client-ui-voice-input
   - @deepseek-ai/dsh-experimental-speech-to-text
   - @deepseek-ai/dsh-experimental-speech-to-text-sensevoice
   - @deepseek-ai/dsh-experimental-api-speech-to-text
   - @deepseek-ai/dsh-speech-to-text-deepseek
   - sherpa-onnx-node
   - sherpa-onnx-linux-x64
4. 在目标用户 web profile 的 package.json 的 dsh.profile.bundles 中追加：
   @deepseek-ai/dsh-experimental-voice-input-bundle
   （已存在则跳过，脚本可重复运行，幂等。）
安装脚本不修改 /deepseek-harness/app 以外的任何系统级配置，也不需要联网。

五、识别来源配置（任选其一）
----------------------------------------------------------------
1. 云端 DeepSeek API（推荐，内网无本地算力时用这个）
   - 登录 DeepSeek 账号，或在 DSH 设置中配置 DeepSeek API Key；
   - DSH 用 DeepSeek 凭据调用 /v1/tools/asr，无需下载模型；
   - 账号登录优先于 API Key。未登录/未配置时麦克风处会提示
     sign-in-required（需登录或配置 Key）。
2. 本地 SenseVoice（可选）
   - CPU 推理（sherpa-onnx，INT8 模型约 239MB，默认 2 线程，不需要 GPU）；
   - 模型需联网从 Hugging Face / HF-Mirror 下载，或提前准备缓存；
   - UOS 20 的 glibc 2.28 还需要补 libstdc++ / 兼容运行时；当前未打这个
     补丁，内网无本地算力时建议直接用云端 API。
   - 附加包不包含这 239MB 的模型文件。

六、为什么附加包只有 11.3MB，而界面提示约 1GB？
----------------------------------------------------------------
附加包 11.3MB 只是"程序"：8 个语音 npm 包（UI、Provider、sherpa-onnx
原生运行库等），压缩前约 34MB，压缩后约 11.3MB。它不含本地识别模型。

本地 SenseVoice 的模型是启用后在"下载并准备"时另外下载的（不入附加包）：
  默认 precision=int8（推荐）：
    model.int8.onnx   239,233,841 字节（228.2 MiB）
    tokens.txt            315,894 字节
    silero_vad.onnx     1,807,522 字节
    合计约 241.4MB（230.2 MiB）
  precision=fp32（较大的参考权重）：
    model.onnx        937,617,178 字节（894.2 MiB）
    tokens + VAD        约 2.1MB
    合计约 939.7MB（896.2 MiB）
  如果 int8 和 fp32 都下过，缓存加起来约 1.18GB，看起来就是"1G多"。

界面上的"建议预留约 1 GB，包含模型、运行时和下载缓存"来自
setupEstimate（int8=1,000,000,000 字节；fp32=2,000,000,000 字节），
是磁盘/内存预留估算（含内存占用与下载临时空间），不是实际下载大小。
默认 int8 实际只下载约 231 MiB。

如果已登录 DeepSeek 账号或配置了 DeepSeek API Key，defaultProvider=auto
会优先用云端 DeepSeek ASR（/v1/tools/asr），无需下载本地模型；
只有两个云端凭据都没有、或显式选择本地 SenseVoice 时才需要准备模型。
本附加包不含模型离线包；完全离线且要本地识别时需要另行准备模型文件
（INT8 约 230MB；目前 UOS 20 glibc 2.28 仍需先解决 sherpa-onnx 的
GLIBC_2.32 / GLIBCXX_3.4.29 兼容问题）。

七、升级、关闭与恢复
----------------------------------------------------------------
- 主包升级（DSH 版本不变，如 0.3.0-rc.4 内换新构建）：主包会替换 app/，
  installer.sh 会在 seed-profile 前从 /deepseek-harness/voice-input/payload
  自动复制回这 8 个包（版本匹配时），保留 profile 里的 Voice Input。
  已实测强制重装 core 后日志出现「已恢复语音输入附加包（0.3.0-rc.4）」。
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
重启后在 Web 输入框工具栏出现麦克风「开始录音」按钮；点击即可录音/转写（需先配置识别来源）。

九、常见问题
----------------------------------------------------------------
- 报「版本不匹配：当前 DSH x，语音输入附加包 y」：拿错附加包版本，请用与
  当前 DSH 匹配的额外包。
- 提示「尚未找到 web profile」：主包还没启动/播种过；先启动一次主 DSH
  （或运行主安装器），再运行本脚本。
- 看不到麦克风：确认已重启桌面壳（不是只关窗口——托盘退出后再打开），
  并在插件页确认 Voice Input 为开启；再看插件详情里的识别服务状态
  （未登录/没有 API Key 会提示需要登录或配置）。
- 麦克风录音无权限：在系统设置允许 Electron/DeepSeek Harness 使用麦克风；
  Electron 只授权本机 DSH 页面。
- 安装后把语音关了，下次升级会自己开吗：不会；关闭状态会随 profile 保留。
================================================================
