// Chrome 108–110 / 360 enterprise browser compatibility for univer's Puppeteer.
//
// Puppeteer-core 25.11.0 initialises target discovery with
//   Target.setAutoAttach { filter: [{type:'page', exclude:true}, {}] }
// and waits for tab targets to attach. Chrome 111+ interprets that filter as
// "attach tab targets and not page targets", but Chrome 108–110 implement
// TargetFilter with early allowlist semantics: the trailing {} does not
// re-include an excluded type, so nothing is auto-attached and launch() waits
// for Target.attachedToTarget forever. This is the same workaround as the
// @yezack/chrome-devtools-mcp-108 fork: probe the browser major version once
// per connection and drop `filter` below 111 so page targets attach directly.
//
// Applied to the materialised plugin tree at build time (see materialize-uos.sh).
// Fails closed if puppeteer is not the pinned 25.11.0 or the anchor moved.
import fs from 'node:fs'
import path from 'node:path'

const appDir = process.argv[2]
if (appDir === undefined) {
  console.error('用法: patch-puppeteer-legacy-autoattach.mjs <patch-root>')
  process.exit(1)
}

const pluginRoot = [
  path.join(appDir, 'node_modules', 'dsh-univer-office'),
  path.join(appDir, 'node_modules', '@yezack', 'dsh-univer-office'),
].find((candidate) => fs.existsSync(path.join(candidate, 'package.json')))
if (pluginRoot === undefined) {
  console.error(`[patch-puppeteer] 未找到 univer-office 插件目录（${appDir}）`)
  process.exit(1)
}
const puppeteerRoot = path.join(pluginRoot, 'node_modules', 'puppeteer-core')
const manifestFile = path.join(puppeteerRoot, 'package.json')
if (!fs.existsSync(manifestFile)) {
  console.error(`[patch-puppeteer] 未找到 ${manifestFile}`)
  process.exit(1)
}
const version = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).version
if (version !== '25.11.0') {
  console.error(`[patch-puppeteer] 期望 puppeteer-core 25.11.0，实际 ${version}，拒绝猜测`)
  process.exit(1)
}

const file = path.join(puppeteerRoot, 'lib', 'puppeteer', 'cdp', 'TargetManager.js')
if (!fs.existsSync(file)) {
  console.error(`[patch-puppeteer] 未找到 ${file}`)
  process.exit(1)
}
const source = fs.readFileSync(file, 'utf8')
if (source.includes('__dshCompatAutoAttachParams')) {
  console.log('[patch-puppeteer] 已打过补丁，跳过')
  process.exit(0)
}

const pattern = /await this\.#connection\.send\('Target\.setAutoAttach', (\{[\s\S]*?\})\);/
const match = pattern.exec(source)
if (match === null || source.indexOf(match[0], match.index + 1) !== -1) {
  console.error('[patch-puppeteer] TargetManager.initialize 的 Target.setAutoAttach 锚点缺失或不唯一，拒绝猜测')
  process.exit(1)
}

const helper = `

// --- DSH fork: legacy Target.TargetFilter compatibility (Chrome 108-110) ---
const __dshLegacyTargetFilterMaxMajor = 111
const __dshMajorByConnection = new WeakMap()

function __dshBrowserMajor(connection) {
  let pending = __dshMajorByConnection.get(connection)
  if (!pending) {
    pending = Promise.resolve()
      .then(() => connection.send('Browser.getVersion', {}))
      .then((result) => {
        const product = result && typeof result.product === 'string' ? result.product : ''
        const match = /(\\d+)\\./.exec(product)
        return match ? Number(match[1]) : 0
      })
      .catch(() => 0)
    __dshMajorByConnection.set(connection, pending)
  }
  return pending
}

async function __dshCompatAutoAttachParams(connection, params) {
  const major = await __dshBrowserMajor(connection)
  if (major > 0 && major < __dshLegacyTargetFilterMaxMajor && 'filter' in params) {
    const next = { ...params }
    delete next.filter
    return next
  }
  return params
}
`

const patchedCall = `await this.#connection.send('Target.setAutoAttach', await __dshCompatAutoAttachParams(this.#connection, ${match[1]}));`
const patched = source.replace(match[0], patchedCall)
if (!patched.includes(patchedCall)) {
  console.error('[patch-puppeteer] 替换失败')
  process.exit(1)
}
fs.writeFileSync(file, patched + helper)
console.log(`[patch-puppeteer] 已打 Chrome<111 TargetFilter 兼容补丁（puppeteer-core ${version}）`)
