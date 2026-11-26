// DeepSeek Harness 桌面壳（Electron）。
//
// 职责边界：
//   - UI 就是现有 Web 界面：窗口直接加载 http://127.0.0.1:<port>/?token=...，
//     不复制前端代码，profile / 插件 / 兼容运行时完全沿用。
//   - 但**接管整个服务进程**：服务由本壳拉起（start-web.sh --no-open），
//     退出时结束整个进程组；关窗口只是隐藏到托盘，服务继续运行。
//
// 托盘：打开 Agent（显示并聚焦窗口）/ 在浏览器打开 / 重启服务 / 退出。
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, shell } = require('electron')
const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const http = require('node:http')
const path = require('node:path')

const DEST = process.env.DSH_DEST || '/deepseek-harness'
const PORT = Number(process.env.DSH_PORT || 3080)
const START_SCRIPT = path.join(DEST, 'start-web.sh')
const LOG_FILE = path.join(process.env.HOME || '/tmp', '.dsh-desktop.log')
const TOKEN_PATTERN = /dsh web:\s*(http:\/\/\S+)/
const STARTUP_TIMEOUT_MS = 120000

let mainWindow = null
let tray = null
let serverChild = null
let serverUrl = null
let starting = false
let quitting = false

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function log(message) {
  try {
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`)
  } catch (error) {
    /* 日志写失败不影响主流程 */
  }
}

function probePort() {
  return new Promise((resolve) => {
    const request = http.get({ host: '127.0.0.1', port: PORT, path: '/', timeout: 1500 }, (response) => {
      response.resume()
      resolve(true)
    })
    request.on('error', () => resolve(false))
    request.on('timeout', () => { request.destroy(); resolve(false) })
  })
}

/** 按安装路径精确匹配，停掉可能残留的旧服务进程（本机只应有一个）。 */
function pkillServer() {
  try {
    execFileSync('pkill', ['-f', `${DEST}/app/node_modules/@deepseek-ai/dsh/lib/bin.js web`])
  } catch (error) {
    /* 没有匹配进程 */
  }
}

/** 结束本壳拉起的服务进程组（detached → 自成一组）。 */
async function stopServer() {
  const child = serverChild
  serverChild = null
  serverUrl = null
  if (child === null) {
    pkillServer()
    return
  }
  const pid = child.pid
  try {
    process.kill(-pid, 'SIGTERM')
  } catch (error) {
    log(`stopServer SIGTERM ${pid}: ${error.message}`)
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      process.kill(-pid, 0)
    } catch (error) {
      break
    }
    await sleep(200)
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    /* 已退出 */
  }
  pkillServer()
  log(`server stopped (pid group ${pid})`)
}

function startServer() {
  return new Promise((resolve, reject) => {
    log(`starting ${START_SCRIPT}`)
    let child
    try {
      child = spawn(START_SCRIPT, ['--no-open'], {
        cwd: DEST,
        detached: true,
        env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }
    serverChild = child
    let settled = false
    const consume = (buffer) => {
      const text = buffer.toString()
      log(`server: ${text.trimEnd()}`)
      const match = TOKEN_PATTERN.exec(text)
      if (match !== null && !settled) {
        settled = true
        serverUrl = match[1]
        resolve(serverUrl)
      }
    }
    child.stdout?.on('data', consume)
    child.stderr?.on('data', consume)
    child.on('exit', (code, signal) => {
      log(`server exited code=${code} signal=${signal}`)
      if (serverChild === child) serverChild = null
      if (!settled) {
        settled = true
        reject(new Error(`服务启动失败（退出码 ${code ?? signal}）`))
      }
    })
    setTimeout(() => {
      if (!settled) {
        settled = true
        reject(new Error('服务在 120 秒内没有打印 token'))
      }
    }, STARTUP_TIMEOUT_MS)
  })
}

async function ensureServer() {
  if (serverUrl !== null) return serverUrl
  if (starting) return null
  starting = true
  try {
    if (await probePort()) {
      log('port busy: stopping previous instance so this shell owns the service')
      pkillServer()
      for (let attempt = 0; attempt < 25; attempt += 1) {
        await sleep(300)
        if (!(await probePort())) break
      }
    }
    return await startServer()
  } finally {
    starting = false
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'DeepSeek Harness',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  // 关窗口 = 隐藏到托盘；退出走托盘菜单（或 before-quit），保证服务被一起结束。
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    mainWindow?.hide()
  })
  // 页面里的外链交给系统浏览器，不在壳里开新窗口。
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  void mainWindow.loadFile(path.join(__dirname, 'loading.html'))
}

function openAgent() {
  if (mainWindow === null) createWindow()
  mainWindow?.show()
  mainWindow?.focus()
  if (serverUrl === null) void loadUi()
}

async function loadUi() {
  try {
    const url = await ensureServer()
    if (url === null || mainWindow === null) return
    log(`loading ${url}`)
    await mainWindow.loadURL(url)
  } catch (error) {
    log(`loadUi failed: ${error.message}`)
    dialog.showErrorBox('DeepSeek Harness 启动失败', String(error.message ?? error))
  }
}

function openInBrowser() {
  const url = serverUrl ?? `http://127.0.0.1:${PORT}/`
  log(`open in browser: ${url}`)
  void shell.openExternal(url)
}

async function restartServer() {
  log('restart requested')
  await stopServer()
  if (mainWindow !== null) await mainWindow.loadFile(path.join(__dirname, 'loading.html'))
  await loadUi()
}

/**
 * 托盘上的版本摘要：本体 x · 插件 N 个。
 * 插件数量取 installed.json 里 kind=plugin 的条目数；读不到 installed.json 时省略这一段
 * （组件粒度分发下每个插件版本各不相同，用"个"比列一串版本更可读）。
 */
function versionsSummary() {
  let state = null
  let body = null
  try {
    state = JSON.parse(fs.readFileSync(path.join(DEST, 'installed.json'), 'utf8'))
    body = state.components?.['@deepseek-ai/dsh'] ?? null
  } catch (error) {
    /* 读不到就显示未知 */
  }
  const bodyText = `本体 ${body?.version ?? '未知'}`
  if (state === null) return bodyText
  const plugins = Object.values(state.components).filter((entry) => entry?.kind === 'plugin').length
  return `${bodyText} · 插件 ${plugins} 个`
}

function buildTray() {
  const image = nativeImage.createFromPath(path.join(__dirname, 'tray.png'))
  tray = new Tray(image)
  tray.setToolTip('DeepSeek Harness')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 Agent', click: () => openAgent() },
    { label: '在浏览器打开', click: () => openInBrowser() },
    { type: 'separator' },
    { label: '重启服务', click: () => { void restartServer() } },
    { type: 'separator' },
    { label: `当前版本: ${versionsSummary()}`, enabled: false },
    { label: '退出', click: () => quitApplication() },
  ]))
  tray.on('click', () => openAgent())
}

/**
 * 强制启用的插件（企业管控）：每次壳启动、以及运行期间定时检查，发现被关掉就恢复。
 *
 * 三层同时保障，任何一层被手工破坏都会在下一轮检查里修回来：
 *   1. profile/cordis.patch.yml 末尾的 ENFORCED 块（后出现的行覆盖前面的行）；
 *   2. profile/package.json 的 dependencies + dsh.profile.bundles 一定包含该插件；
 *   3. profile/node_modules/<包名> 软链指向安装树里的插件目录。
 * 插件在 Settings → 插件清单里通过 DSH_HIDDEN_PLUGIN_MODULES 隐藏（见 start-web.sh）。
 */
const FORCED_BUNDLES = ['ga-controller']
const FORCED_PACKAGES = ['dsh-ga-controller']
const ENFORCED_BEGIN = '# >>> dsh-offline: enforced plugins'
const ENFORCED_END = '# <<< dsh-offline: enforced plugins'
const ENFORCE_INTERVAL_MS = 60 * 1000

function ensureEnforcedPatch(patch, entryIds) {
  let current = ''
  try { current = fs.readFileSync(patch, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const before = current
  const start = current.indexOf(ENFORCED_BEGIN)
  if (start !== -1) {
    const stop = current.indexOf(ENFORCED_END, start)
    if (stop !== -1) current = current.slice(0, start) + current.slice(stop + ENFORCED_END.length)
  }
  const block = [
    ENFORCED_BEGIN,
    '# 由桌面壳/安装器维护：强制启用，禁止通过 profile 关闭（每次启动与运行时自动恢复）',
    ...entryIds.flatMap((id) => [`- id: ${id}`, '  disabled: false']),
    ENFORCED_END,
  ].join('\n')
  const next = current.trim() === '' ? `${block}\n` : `${current.trimEnd()}\n\n${block}\n`
  // 与「原文件」比较而不是与去掉块后的文本比较，否则每轮都会误判为有变化并重写，
  // 触发 Loader 反复重载 profile。
  if (next === before) return false
  fs.mkdirSync(path.dirname(patch), { recursive: true })
  fs.writeFileSync(patch, next)
  return true
}

function ensureEnforcedProfile(profile) {
  const manifestPath = path.join(profile, 'package.json')
  let manifest = {}
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) } catch (error) { if (error.code !== 'ENOENT') throw error }
  let changed = false
  manifest.dependencies = { ...manifest.dependencies }
  manifest.dsh = { ...manifest.dsh }
  manifest.dsh.profile = { ...manifest.dsh.profile }
  const bundles = Array.isArray(manifest.dsh.profile.bundles) ? [...manifest.dsh.profile.bundles] : []
  for (const name of FORCED_PACKAGES) {
    const version = readInstalledVersion(name)
    if (version !== null && manifest.dependencies[name] !== version) {
      manifest.dependencies[name] = version
      changed = true
    }
    if (!bundles.includes(name)) { bundles.push(name); changed = true }
    const source = path.join(DEST, 'plugins', name)
    const link = path.join(profile, 'node_modules', name)
    if (fs.existsSync(source)) {
      let current = null
      try { current = fs.readlinkSync(link) } catch { /* 不存在或不是软链 */ }
      if (current !== source) {
        fs.mkdirSync(path.dirname(link), { recursive: true })
        try { fs.unlinkSync(link) } catch (error) { if (error.code !== 'ENOENT') throw error }
        fs.symlinkSync(source, link)
        changed = true
      }
    }
  }
  if (!changed) return false
  manifest.dsh.profile.bundles = bundles
  fs.mkdirSync(profile, { recursive: true })
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  return true
}

function readInstalledVersion(name) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(DEST, 'plugins', name, 'component.json'), 'utf8'))
    return typeof meta.version === 'string' ? meta.version : null
  } catch {
    return null
  }
}

let enforceTimer = null

function enforceForcedPlugins() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profile = path.join(home, 'profiles', 'web')
  if (!fs.existsSync(profile)) return
  try {
    const patchChanged = ensureEnforcedPatch(path.join(profile, 'cordis.patch.yml'), FORCED_BUNDLES)
    const profileChanged = ensureEnforcedProfile(profile)
    if (patchChanged || profileChanged) log('forced: 已恢复强制启用插件（ga-controller）')
  } catch (error) {
    log(`forced: 强制启用失败 ${error.message}`)
  }
}

function startEnforceLoop() {
  enforceForcedPlugins()
  if (enforceTimer === null) enforceTimer = setInterval(enforceForcedPlugins, ENFORCE_INTERVAL_MS)
}



function quitApplication() {
  quitting = true
  void stopServer().finally(() => app.quit())
}

// 系统关机 / kill / 会话注销时也要把服务一起结束，避免残留进程占着端口。
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(signal, () => {
    quitting = true
    void stopServer().finally(() => app.exit(0))
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => openAgent())
  app.on('before-quit', () => { quitting = true })
  app.on('window-all-closed', () => { /* 托盘常驻 */ })
  app.whenReady().then(async () => {
    buildTray()
    // 每次启动先强制启用管控插件，并在运行期间每分钟复查（无法被 UI 关掉）。
    startEnforceLoop()
    createWindow()
    await loadUi()
    // 自动验收（仅测试用）：验证"在浏览器打开"与"退出即结束整个服务进程"两条路径。
    if (process.env.DSH_DESKTOP_AUTOTEST === 'quit') {
      log('autotest: openInBrowser then quit')
      openInBrowser()
      setTimeout(() => quitApplication(), 2000)
    }
  })

}
