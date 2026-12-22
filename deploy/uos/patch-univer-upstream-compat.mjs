// Deployment compatibility patches for the upstream dsh-univer-office package.
//
// We ship the official upstream package (dsh-univer-office@0.8.2) instead of the
// old @yezack fork, but keep the two compatibility changes that the fork carried
// for this offline UOS 20 / 360 deployment:
//
//  1. UNIVER_NODE_BINARY override for the spawned Gateway and Unit Content
//     Worker. They load the native Univer bindings, which need a newer glibc
//     than the UOS 20 host. The fork added this in commit 0e107d9; the compiled
//     upstream host bundle uses process.execPath directly in both places.
//  2. One live floating preview at a time (upstream v0.5.2 caps it at three).
//     The fork's fix kept only one Viewer so a conversation editing several
//     files cannot spawn several heavy Univer instances; upstream's lazy review
//     cards (unmount when folded/historical) already match our previous fix.
//
// Fails closed if the upstream package version or anchors differ from 0.8.2.
import fs from 'node:fs'
import path from 'node:path'

const appDir = process.argv[2]
if (appDir === undefined) {
  console.error('用法: patch-univer-upstream-compat.mjs <patch-root>')
  process.exit(1)
}

const pluginRoot = path.join(appDir, 'node_modules', 'dsh-univer-office')
const manifestFile = path.join(pluginRoot, 'package.json')
if (!fs.existsSync(manifestFile)) {
  console.error(`[patch-univer] 未找到 ${manifestFile}`)
  process.exit(1)
}
const version = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).version
if (version !== '0.8.2') {
  console.error(`[patch-univer] 期望 dsh-univer-office 0.8.2，实际 ${version}，拒绝猜测`)
  process.exit(1)
}

const indexPath = path.join(pluginRoot, 'lib', 'index.js')
let indexSource = fs.readFileSync(indexPath, 'utf8')
if (!indexSource.includes('function univerNodeBinary')) {
  const gatewayAnchor = 'command: process.execPath,\n    args: [GATEWAY_ENTRY],'
  const workerAnchor = 'const child = spawn2(process.execPath, [UNIT_CONTENT_WORKER_ENTRY], {'
  if (!indexSource.includes(gatewayAnchor) || !indexSource.includes(workerAnchor)) {
    console.error('[patch-univer] lib/index.js 中 Gateway/Worker 的 process.execPath 锚点缺失，拒绝猜测')
    process.exit(1)
  }
  indexSource = indexSource.replace(gatewayAnchor, 'command: univerNodeBinary(),\n    args: [GATEWAY_ENTRY],')
  indexSource = indexSource.replace(workerAnchor, 'const child = spawn2(univerNodeBinary(), [UNIT_CONTENT_WORKER_ENTRY], {')
  indexSource += `

// --- DSH offline deployment patch: allow UNIVER_NODE_BINARY for Gateway/Worker ---
function univerNodeBinary() {
  const override = process.env.UNIVER_NODE_BINARY?.trim()
  return override !== undefined && override.length > 0 ? override : process.execPath
}
`
  fs.writeFileSync(indexPath, indexSource)
  console.log('[patch-univer] 已接回 UNIVER_NODE_BINARY（Gateway + Unit Content Worker）')
} else {
  console.log('[patch-univer] Node 二进制覆盖补丁已存在，跳过')
}

const clientPath = path.join(pluginRoot, 'lib', 'client.js')
let clientSource = fs.readFileSync(clientPath, 'utf8')
if (clientSource.includes('var MAX_WINDOWS = 1;')) {
  console.log('[patch-univer] 单浮窗补丁已存在，跳过')
} else if (clientSource.includes('var MAX_WINDOWS = 3;')) {
  const count = clientSource.split('var MAX_WINDOWS = 3;').length - 1
  if (count !== 1) {
    console.error(`[patch-univer] MAX_WINDOWS 锚点出现 ${count} 次，拒绝猜测`)
    process.exit(1)
  }
  clientSource = clientSource.replace('var MAX_WINDOWS = 3;', 'var MAX_WINDOWS = 1;')
  fs.writeFileSync(clientPath, clientSource)
  console.log('[patch-univer] 已把浮窗上限从 3 调回 1（同 fork 的性能兼容行为）')
} else {
  console.error('[patch-univer] lib/client.js 中未找到 MAX_WINDOWS = 3，拒绝猜测')
  process.exit(1)
}
