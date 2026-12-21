// DeepSeek Harness 桌面壳（Electron）。
//
// 职责边界：
//   - UI 就是现有 Web 界面：窗口直接加载 http://127.0.0.1:<port>/?token=...，
//     不复制前端代码，profile / 插件 / 兼容运行时完全沿用。
//   - 但**接管整个服务进程**：服务由本壳拉起（start-web.sh --no-open），
//     退出时结束整个进程组；关窗口只是隐藏到托盘，服务继续运行。
//
// 托盘：打开 Agent（显示并聚焦窗口）/ 在浏览器打开 / 重启服务 / 退出。
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, shell, session } = require('electron')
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
 * 托盘上的版本摘要：分发版本 x · 插件 N 个。
 * 分发版本取安装树顶层 `.installed-version`（与检查更新用的当前版本同源，避免托盘、
 * 更新提示、实际安装版本三处互相矛盾）；插件数量取 installed.json 里 kind=plugin 的
 * 条目数，读不到时省略这一段。
 */
function versionsSummary() {
  const current = installedVersion() ?? '未知'
  let state = null
  try {
    state = JSON.parse(fs.readFileSync(path.join(DEST, 'installed.json'), 'utf8'))
  } catch (error) {
    /* 读不到就只显示分发版本 */
  }
  const bodyText = `版本 ${current}`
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
    { label: '检查更新…', click: () => { void checkForUpdate('manual') } },
    { label: '重启服务', click: () => { void restartServer() } },
    { type: 'separator' },
    { label: `当前版本: ${versionsSummary()}`, enabled: false },
    { label: '退出', click: () => quitApplication() },
  ]))
  tray.on('click', () => openAgent())
}

// ---------- 自动检测更新（内网发布站） ----------
//
// 发布站（release-portal）提供公开只读接口：
//   GET /api/apps/<slug>/update?platform=linux&arch=x64&current_version=<版本>
//   响应：update_available / force / latest_version / min_supported_version /
//         release.notes_md / files[].stable_url
// 页面路由是 /apps/<slug>，即下载详情页。
//
// 行为：启动后延迟 DSH_UPDATE_START_DELAY_MS（默认 15s）检查一次，之后每
// DSH_UPDATE_INTERVAL_MS（默认 6h）复查。发现新版本时默认直接打开下载页
// （DSH_UPDATE_AUTO_OPEN=0 时改为弹窗询问）；force=true 时弹不可绕过的提示
// （前往下载 / 退出）。任何网络或解析失败都只写日志，绝不阻塞启动。
const UPDATE_API = process.env.DSH_UPDATE_API
  || 'http://softwaredownload.yjjy.sjq.sh/api/apps/deepseek-harness-dsh/update'
const UPDATE_PAGE = process.env.DSH_UPDATE_PAGE
  || 'http://softwaredownload.yjjy.sjq.sh/apps/deepseek-harness-dsh'
const UPDATE_ENABLED = process.env.DSH_UPDATE_ENABLED !== '0'
const UPDATE_AUTO_OPEN = process.env.DSH_UPDATE_AUTO_OPEN !== '0'
const UPDATE_INTERVAL_MS = Number(process.env.DSH_UPDATE_INTERVAL_MS || 6 * 60 * 60 * 1000)
const UPDATE_START_DELAY_MS = Number(process.env.DSH_UPDATE_START_DELAY_MS || 15000)
let updateTimer = null
let checkedUpdateVersion = null

/** 安装版本号：组件式分发下以份发布版本的构建戳为准（如 20261127.0630）。 */
function installedVersion() {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(DEST, '.installed-version'), 'utf8'))
    return typeof meta.version === 'string' ? meta.version : null
  } catch {
    return null
  }
}

/** 简单 GET JSON（不引入依赖）；任何失败返回 null。 */
function fetchJson(url, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const request = http.get(url, {
      timeout: timeoutMs,
      headers: { accept: 'application/json', 'user-agent': `dsh-desktop/${installedVersion() ?? 'unknown'}` },
    }, (response) => {
      if (response.statusCode !== 200) {
        response.resume()
        log(`update: HTTP ${response.statusCode} ${url}`)
        finish(null)
        return
      }
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => {
        try {
          finish(JSON.parse(body))
        } catch (error) {
          log(`update: 响应不是 JSON（${error.message}）`)
          finish(null)
        }
      })
    })
    request.on('error', (error) => { log(`update: 请求失败 ${error.message}`); finish(null) })
    request.on('timeout', () => { log('update: 请求超时'); request.destroy(); finish(null) })
  })
}

async function checkForUpdate(trigger) {
  if (!UPDATE_ENABLED) {
    log('update: 已禁用（DSH_UPDATE_ENABLED=0）')
    if (trigger === 'manual' && mainWindow !== null) {
      dialog.showMessageBox(mainWindow, { type: 'info', title: '检查更新', message: '自动更新检查已禁用', detail: 'DSH_UPDATE_ENABLED=0' })
    }
    return
  }
  const current = installedVersion()
  if (current === null) {
    log('update: 读不到安装版本，跳过')
    return
  }
  // 只按版本判定，不带 platform/arch：发布站对「目标版本没有该平台文件」会返回
  // update_available=false（reason=no_file_for_platform）。带平台会把"发布站有新版但
  // 文件平台标记不一致"误判成"已是最新"，这正是之前出现矛盾提示的原因。
  // 本机行为只是跳转下载页，不需要接口返回 files。
  const url = `${UPDATE_API}?current_version=${encodeURIComponent(current)}`
  const info = await fetchJson(url, 6000)
  if (info === null) {
    if (trigger === 'manual' && mainWindow !== null) {
      dialog.showMessageBox(mainWindow, { type: 'warning', title: '检查更新失败', message: '无法连接发布站', detail: `${UPDATE_API}\n\n请检查网络或稍后再试。` })
    }
    return
  }
  const latest = typeof info.latest_version === 'string' ? info.latest_version : null
  const reason = typeof info.reason === 'string' ? info.reason : null
  if (info.update_available !== true) {
    log(`update: 无需更新（当前 ${current}${latest === null ? '' : `，通道最新 ${latest}`}，reason=${reason ?? 'up_to_date'}）`)
    // 版本确实更新、只是发布的文件没有匹配本机平台/架构：不能谎报"已是最新"。
    // 启动检查时按默认策略跳转下载页；手动检查给出明确说明。
    if (reason === 'no_file_for_platform' && UPDATE_AUTO_OPEN) {
      log(`update: 发布站有新版 ${latest ?? ''} 但无本机平台文件，仍跳转下载页 ${UPDATE_PAGE}`)
      void shell.openExternal(UPDATE_PAGE)
      return
    }
    if (trigger === 'manual' && mainWindow !== null) {
      let message = '已是最新版本'
      let detail = `当前版本 ${current}${latest === null ? '' : `（发布站最新 ${latest}）`}`
      let buttons = ['确定']
      if (reason === 'no_file_for_platform') {
        message = '发布站有更新，但没有匹配的安装包'
        detail = `当前版本 ${current}，发布站最新 ${latest}。\n发布的文件缺少本机平台/架构的标记（请检查发布时填写的 platform/arch），可直接去下载页查看全部文件。`
        buttons = ['前往下载', '关闭']
      }
      const result = await dialog.showMessageBox(mainWindow, {
        type: reason === 'no_file_for_platform' ? 'warning' : 'info',
        title: '检查更新', message, detail, buttons,
        defaultId: 0, cancelId: buttons.length - 1, noLink: true,
      })
      if (reason === 'no_file_for_platform' && result.response === 0) void shell.openExternal(UPDATE_PAGE)
    }
    return
  }
  // 同一版本只提示一次；手动检查始终提示。
  if (trigger !== 'manual' && checkedUpdateVersion === latest) {
    log(`update: 新版本 ${latest} 本进程已提示过，跳过`)
    return
  }
  checkedUpdateVersion = latest
  const notes = typeof info.release?.notes_md === 'string' ? info.release.notes_md.trim() : ''
  log(`update: 发现新版本 ${latest ?? '未知'}（当前 ${current}，force=${info.force === true}），下载页 ${UPDATE_PAGE}`)
  if (info.force === true) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '必须更新',
      message: `当前版本 ${current} 已不再受支持，请更新到 ${latest ?? '最新版本'}。`,
      detail: `${notes}\n\n更新方式：在下载页面获取最新离线安装包后重新安装。`.trim(),
      buttons: ['前往下载', '退出'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    if (response === 0) void shell.openExternal(UPDATE_PAGE)
    else quitApplication()
    return
  }
  if (UPDATE_AUTO_OPEN) {
    log(`update: 自动跳转下载页 ${UPDATE_PAGE}`)
    void shell.openExternal(UPDATE_PAGE)
    return
  }
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: '发现新版本',
    message: `新版本 ${latest ?? ''} 可用（当前 ${current}）`,
    detail: notes || '前往下载页面获取最新离线安装包。',
    buttons: ['前往下载', '稍后'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  })
  if (response === 0) void shell.openExternal(UPDATE_PAGE)
}

function startUpdateLoop() {
  if (!UPDATE_ENABLED) {
    log('update: 已禁用（DSH_UPDATE_ENABLED=0）')
    return
  }
  log(`update: 检查地址 ${UPDATE_API}，间隔 ${Math.round(UPDATE_INTERVAL_MS / 60000)} 分钟`)
  setTimeout(() => { void checkForUpdate('startup') }, UPDATE_START_DELAY_MS)
  if (updateTimer === null) updateTimer = setInterval(() => { void checkForUpdate('periodic') }, UPDATE_INTERVAL_MS)
}

/**
 * 强制启用的插件（企业管控）：每次壳启动、以及运行期间定时检查，发现被破坏就恢复。
 *
 * 三层同时保障：
 *   1. $DSH_HOME/cordis.patch.yml 里的 ENFORCED 块（home patch 层，高于 profile，
 *      设置页只写 profile，所以重写它不会影响用户配置）；
 *   2. profile/package.json 的 dependencies + dsh.profile.bundles 一定包含该插件；
 *   3. profile/node_modules/<包名> 软链指向安装树里的插件目录。
 * 插件在设置页的插件清单里通过 DSH_HIDDEN_PLUGIN_MODULES 隐藏（见 start-web.sh）。
 *
 * 注意：不要再把强制启用的行写进用户的 profile/cordis.patch.yml —— 设置页保存
 * 配置时会把新行插进块尾，块重写会吞掉用户刚保存的配置（第三方模型丢失的根因）。
 */
const FORCED_BUNDLES = ['ga-controller']
const FORCED_PACKAGES = ['dsh-ga-controller']
const ENFORCED_BEGIN = '# >>> dsh-offline: enforced plugins'
const ENFORCED_END = '# <<< dsh-offline: enforced plugins'
const ENFORCE_INTERVAL_MS = 60 * 1000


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

/**
 * 强制启用插件的覆盖层。
 *
 * 早先的实现把 ENFORCED 块写进 profile/cordis.patch.yml 末尾，再用「删块 → 重加」的
 * 方式维持。问题是 DSH 的设置页保存配置（例如新增第三方模型）时会**把新行插到
 * 末尾注释之前**，正好落进这个块里，于是下一次块重写把它删掉——表现就是“添加的
 * 第三方模型过一会儿自动丢失”。
 *
 * 现在写到 **home patch 层**（$DSH_HOME/cordis.patch.yml）：DSH 的应用顺序是
 * 插件包层 → profile patch → home patch → 命令行 overlay，所以 home patch 高于
 * 用户可编辑的 profile patch，操作员关不掉插件；而设置页只写 profile patch，
 * 永远不会碰到这个文件。
 */
function enforcedBlockText(entryIds) {
  return [
    ENFORCED_BEGIN,
    '# 由桌面壳/安装器维护：强制启用的插件（home patch 层，高于 profile patch）。',
    '# 不要把这些行复制进 profile/cordis.patch.yml：设置页会往块尾追加配置，重写块会吞掉用户配置。',
    ...entryIds.flatMap((id) => [`- id: ${id}`, '  disabled: false']),
    ENFORCED_END,
    '',
  ].join('\n')
}

function ensureEnforcedOverlay(home) {
  const file = path.join(home, 'cordis.patch.yml')
  let current = ''
  try { current = fs.readFileSync(file, 'utf8') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const before = current
  const start = current.indexOf(ENFORCED_BEGIN)
  if (start !== -1) {
    const stop = current.indexOf(ENFORCED_END, start)
    if (stop !== -1) current = current.slice(0, start) + current.slice(stop + ENFORCED_END.length)
  }
  const rest = current.trim()
  const next = rest === '' ? enforcedBlockText(FORCED_BUNDLES) : `${rest}\n\n${enforcedBlockText(FORCED_BUNDLES)}`
  if (next === before) return false
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(file, next)
  return true
}

/** 旧安装把 ENFORCED 块写在 profile patch 末尾；保留块外的用户行，删掉块本身。 */
function removeLegacyEnforcedBlock(profile) {
  const file = path.join(profile, 'cordis.patch.yml')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8') } catch (error) { if (error.code === 'ENOENT') return false; throw error }
  if (!text.includes(ENFORCED_BEGIN)) return false
  const start = text.indexOf(ENFORCED_BEGIN)
  const stop = text.indexOf(ENFORCED_END, start)
  if (stop === -1) return false
  const next = (text.slice(0, start) + text.slice(stop + ENFORCED_END.length))
    .replace(/\n{3,}/gu, '\n\n')
    .trimEnd() + '\n'
  fs.writeFileSync(file, next)
  return true
}

function enforceForcedPlugins() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profile = path.join(home, 'profiles', 'web')
  if (!fs.existsSync(profile)) return
  try {
    const overlayChanged = ensureEnforcedOverlay(home)
    const legacyRemoved = removeLegacyEnforcedBlock(profile)
    const profileChanged = ensureEnforcedProfile(profile)
    if (overlayChanged || legacyRemoved || profileChanged) log('forced: 已恢复强制启用插件（ga-controller）')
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
    // 语音输入需要麦克风：只授权本机 DSH 页面，其他来源拒绝。
    const isLocalDsh = (url) => {
      try {
        const target = new URL(url)
        return (target.hostname === '127.0.0.1' || target.hostname === 'localhost')
          && (target.protocol === 'http:' || target.protocol === 'https:')
      } catch {
        return false
      }
    }
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const url = details?.requestingUrl || webContents.getURL()
      callback(permission === 'media' && isLocalDsh(url))
    })
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      return permission === 'media' && isLocalDsh(requestingOrigin || webContents?.getURL() || '')
    })
    // 每次启动先强制启用管控插件，并在运行期间每分钟复查（无法被 UI 关掉）。
    startEnforceLoop()
    createWindow()
    await loadUi()
    // 自动检测更新：启动后延迟检查一次，之后按间隔复查（失败只记日志）。
    startUpdateLoop()
    // 自动验收（仅测试用）：验证"在浏览器打开"与"退出即结束整个服务进程"两条路径。
    if (process.env.DSH_DESKTOP_AUTOTEST === 'quit') {
      log('autotest: openInBrowser then quit')
      openInBrowser()
      setTimeout(() => quitApplication(), 2000)
    }
  })

}
