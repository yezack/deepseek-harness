DeepSeek Harness 语音输入离线附加包（UOS）
================================================================
版本：跟随主包 DSH 版本（当前 0.3.0-rc.4）
文件名：dsh-uos-voice-input-0.3.0-rc.4.tar.gz

主 DSH 离线包不再携带语音输入相关的 npm 包（约 34MB，最大的是本地
SenseVoice 的 sherpa-onnx 运行库 32MB）；语音输入改由本附加包单独安装。
安装后主包升级若 DSH 版本没变，会自动恢复；DSH 升级到新版本时请使用
同版本的新语音输入附加包。

安装（先装主包并至少启动过一次）：
  tar xzf dsh-uos-voice-input-0.3.0-rc.4.tar.gz
  cd dsh-uos-voice-input-0.3.0-rc.4
  sudo ./install.sh

脚本做三件事：
  1. 校验当前 DSH 版本与附加包一致（不一致会拒绝安装）；
  2. 把语音输入包复制到 /deepseek-harness/voice-input/payload 持久保存，
     并复制到 /deepseek-harness/app/node_modules；
  3. 在目标用户的 web profile 中启用
     @deepseek-ai/dsh-experimental-voice-input-bundle。
完成后重启桌面壳/重新打开 DeepSeek Harness。首次录音按系统提示授权麦克风。

识别来源：
  - 云端 DeepSeek API：登录 DeepSeek 账号，或在 DSH 设置中配置 DeepSeek API Key
    （使用 /v1/tools/asr），无需本地算力；
  - 本地 SenseVoice：CPU 推理（sherpa-onnx，INT8 模型约 239MB，默认 2 线程），
    模型需联网下载或提前缓存。UOS 20 的 glibc 2.28 还需要额外的 libstdc++ /
    兼容运行时补丁，当前未打该补丁；内网无本地算力时建议直接使用云端 API。

不用时可在 Web 左侧「插件」→ Voice Input / 语音输入 中关闭；关闭后主包
再次升级不会自动把它打开（附加包文件仍在，可随时重新开启）。
可选变量：DSH_DEST（默认 /deepseek-harness）、DSH_USER、DSH_HOME。
