#!/bin/bash
# DeepSeek Harness 语音输入离线附加包安装脚本（UOS）。
#
# 主离线包不再携带语音输入相关 npm 包；本附加包把它们安装回
# $DEST/app/node_modules，在目标用户的 web profile 中启用 Voice Input bundle，
# 并把随包的 SenseVoice int8 模型放进该用户的 DSH 模型缓存目录。
# 主包升级时会从 $DEST/voice-input/payload 自动恢复（仅当 DSH 版本仍匹配）。
#
# 用法：
#   sudo ./install.sh
# 可选环境变量：DSH_DEST、DSH_USER、DSH_HOME（语义同主安装器）。
set -e

HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="${DSH_DEST:-/deepseek-harness}"
PAYLOAD="$HERE/payload"
MODELS="$HERE/models"

NODE_BIN="${NODE:-$DEST/node/bin/node}"
[ -x "$NODE_BIN" ] || NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ] || [ ! -x "$NODE_BIN" ]; then
  echo "ERROR 找不到 Node 运行时（$DEST/node/bin/node）" >&2
  exit 1
fi

MAIN_PKG="$DEST/app/node_modules/@deepseek-ai/dsh/package.json"
VOICE_PKG="$PAYLOAD/@deepseek-ai/dsh-experimental-voice-input-bundle/package.json"
if [ ! -f "$MAIN_PKG" ]; then
  echo "ERROR 请先安装 DSH 主离线包（$MAIN_PKG 不存在）" >&2
  exit 1
fi
if [ ! -f "$VOICE_PKG" ]; then
  echo "ERROR 附加包不完整（缺 $VOICE_PKG）" >&2
  exit 1
fi

MAIN_VER="$("$NODE_BIN" -p "require('$MAIN_PKG').version")"
VOICE_VER="$("$NODE_BIN" -p "require('$VOICE_PKG').version")"
if [ "$MAIN_VER" != "$VOICE_VER" ]; then
  echo "ERROR 版本不匹配：当前 DSH $MAIN_VER，语音输入附加包 $VOICE_VER。请使用匹配当前 DSH 版本的语音输入附加包。" >&2
  exit 1
fi

# 1. 持久保存一份 payload，供主包升级（替换 app 树）后由 installer.sh 恢复。
mkdir -p "$DEST/voice-input"
rm -rf "$DEST/voice-input/payload.new"
cp -a "$PAYLOAD" "$DEST/voice-input/payload.new"
rm -rf "$DEST/voice-input/payload"
mv "$DEST/voice-input/payload.new" "$DEST/voice-input/payload"
printf '%s\n' "$VOICE_VER" > "$DEST/voice-input/version"

# 2. 把语音输入相关包放进主安装的 app/node_modules（路径与官方包一致）。
cp -a "$DEST/voice-input/payload/." "$DEST/app/node_modules/"
echo "语音输入附加包文件已安装（DSH $MAIN_VER，payload 留在 $DEST/voice-input）"

# 3. 在目标用户的 web profile 里启用 Voice Input bundle（幂等）。
TARGET_USER="${DSH_USER:-${SUDO_USER:-}}"
TARGET_HOME=""
if [ -n "$TARGET_USER" ] && [ "$TARGET_USER" != "root" ]; then
  TARGET_HOME="$(getent passwd "$TARGET_USER" | cut -d: -f6 || true)"
fi
HOME_DIR="${DSH_HOME:-${TARGET_HOME:+$TARGET_HOME/.dsh}}"
if [ -z "$HOME_DIR" ]; then HOME_DIR="$HOME/.dsh"; fi
PROFILE_PKG="$HOME_DIR/profiles/web/package.json"

# 2b. 把随包的默认 int8 模型放到 Voice Input 的缓存路径（与官方下载路径一致）。
#     models/ 位于附加包顶层（不在 payload/ 中），主包升级恢复 payload 时不会碰它。
if [ -f "$MODELS/sensevoice-onnx/model.int8.onnx" ] && [ -f "$MODELS/sensevoice-onnx/tokens.txt" ] && [ -f "$MODELS/silero/silero_vad.onnx" ]; then
  MODEL_ROOT="$HOME_DIR/speech-to-text/sensevoice/models"
  mkdir -p "$MODEL_ROOT/sensevoice-onnx" "$MODEL_ROOT/silero"
  cp -f "$MODELS/sensevoice-onnx/model.int8.onnx" "$MODEL_ROOT/sensevoice-onnx/model.int8.onnx"
  cp -f "$MODELS/sensevoice-onnx/tokens.txt" "$MODEL_ROOT/sensevoice-onnx/tokens.txt"
  cp -f "$MODELS/silero/silero_vad.onnx" "$MODEL_ROOT/silero/silero_vad.onnx"
  if [ "$(id -u)" = "0" ] && [ -n "$TARGET_USER" ] && [ "$TARGET_USER" != "root" ]; then
    chown -R "$TARGET_USER":"$(id -gn "$TARGET_USER" 2>/dev/null || echo "$TARGET_USER")" "$HOME_DIR/speech-to-text" 2>/dev/null || true
  fi
  echo "本地 SenseVoice int8 模型已安装：$MODEL_ROOT"
else
  echo "提示：本附加包未包含本地 SenseVoice 模型（仅程序）；需要时请另行安装模型包。"
fi

if [ -f "$PROFILE_PKG" ]; then
  "$NODE_BIN" - "$PROFILE_PKG" <<'JSEOF'
const fs = require('node:fs')
const file = process.argv[2]
const bundle = '@deepseek-ai/dsh-experimental-voice-input-bundle'
const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
pkg.dsh = pkg.dsh ?? {}
pkg.dsh.profile = pkg.dsh.profile ?? {}
const bundles = Array.isArray(pkg.dsh.profile.bundles) ? [...pkg.dsh.profile.bundles] : []
if (!bundles.includes(bundle)) bundles.push(bundle)
pkg.dsh.profile.bundles = bundles
fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n')
console.log('[voice-addon] web profile 已启用 Voice Input bundle')
JSEOF
else
  echo "提示：尚未找到 web profile（$PROFILE_PKG）。请先启动一次 DSH 完成 profile 播种，"
  echo "      再重新运行本脚本以启用 Voice Input。"
fi

echo "完成。请重启桌面壳（或重新从桌面入口打开 DeepSeek Harness）加载语音输入。"
echo "云端识别需登录 DeepSeek 账号 / 配置 DeepSeek API Key；本地 SenseVoice 模型已随附加包准备好。"
