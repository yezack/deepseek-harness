// Reuse the project-level glibc compatibility runtime for the local SenseVoice
// worker. The installed UOS host runs on glibc 2.28, while sherpa-onnx.node
// needs GLIBC_2.32 and GLIBCXX_3.4.29. The DSH deployment already ships
// /var/tmp/dsh-node/bin/node-glibc (with the Debian 12 glibc/libstdc++ in
// /var/tmp/dsh-glibc), exported by start-web.sh as DSH_NODE_GLIBC.
//
// The upstream SenseVoice provider spawns its worker with process.execPath,
// which bypasses that wrapper. Patch the compiled upstream package (the voice
// add-on payload) to use DSH_NODE_GLIBC when present, mirroring the univer
// Gateway/Worker override.
import fs from 'node:fs'
import path from 'node:path'

const pluginDir = process.argv[2]
if (pluginDir === undefined) {
  console.error('用法: patch-voice-sensevoice-node.mjs <dsh-experimental-speech-to-text-sensevoice-dir>')
  process.exit(1)
}
const manifest = path.join(pluginDir, 'package.json')
const libFile = path.join(pluginDir, 'lib', 'index.js')
if (!fs.existsSync(manifest) || !fs.existsSync(libFile)) {
  console.error(`[patch-voice-node] 找不到 sensevoice 插件文件: ${pluginDir}`)
  process.exit(1)
}
let source = fs.readFileSync(libFile, 'utf8')
if (source.includes('DSH_NODE_GLIBC')) {
  console.log('[patch-voice-node] DSH_NODE_GLIBC 兼容补丁已存在，跳过')
  process.exit(0)
}
const pattern = /argv: \[\n([\t ]*)process\.execPath,/
const matches = source.match(new RegExp(pattern.source, 'g'))
if (matches === null || matches.length !== 1) {
  console.error(`[patch-voice-node] argv 进程路径锚点数量不为 1（${matches?.length ?? 0}），拒绝猜测`)
  process.exit(1)
}
source = source.replace(pattern, 'argv: [\n$1process.env.DSH_NODE_GLIBC?.trim() || process.execPath,')
if (!source.includes('DSH_NODE_GLIBC')) {
  console.error('[patch-voice-node] 替换失败')
  process.exit(1)
}
fs.writeFileSync(libFile, source)
console.log('[patch-voice-node] 已让 SenseVoice worker 复用 DSH_NODE_GLIBC（node-glibc）')
