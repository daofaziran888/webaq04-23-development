/**
 * 真实断网重载验证：用 CDP 在网络层切到离线，再重载图册，
 * 确认 Service Worker 外壳能让页面离线重开，且离线剖面仍来自已完成回执。
 */
const BASE = 'http://127.0.0.1:9222'

async function newPage() {
  const created = await fetch(`${BASE}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json())
  const ws = new WebSocket(created.webSocketDebuggerUrl)
  await new Promise((resolve) => {
    ws.onopen = resolve
  })
  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message)
      pending.delete(message.id)
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const messageId = ++id
      pending.set(messageId, resolve)
      ws.send(JSON.stringify({ id: messageId, method, params }))
    })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.result.exceptionDetails) {
      throw new Error(`页面异常: ${result.result.exceptionDetails.text}`)
    }
    return result.result.result?.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')
  return {
    send,
    evaluate,
    navigate: async (url) => {
      await send('Page.navigate', { url })
      await new Promise((resolve) => setTimeout(resolve, 1300))
    },
    close: () => ws.close(),
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const results = []
const check = (name, condition, detail = '') => {
  results.push({ name, ok: Boolean(condition), detail })
  console.log(`${condition ? 'PASS' : 'FAIL'} - ${name}${detail ? ` | ${detail}` : ''}`)
}

const page = await newPage()

// 干净起点：清掉同源存储
await page.navigate('http://127.0.0.1:4173/desk.html')
await page.evaluate(`localStorage.clear()`)
await page.navigate('http://127.0.0.1:4173/desk.html')
await sleep(500)

// 确认 SW 已激活
const swState = await page.evaluate(
  `navigator.serviceWorker.getRegistration('/sw.js').then(r => r ? (r.active ? r.active.state : 'none') : 'unregistered')`,
)
check('Service Worker 已注册并激活', swState === 'activated', swState)

// 请求交付并把三段下载完成
await page.evaluate(`document.querySelector('#request-delivery').click()`)
await sleep(150)
for (const key of ['north-slope', 'ridge', 'east-valley']) {
  await page.evaluate(`document.querySelector('[data-testid="download-${key}"]').click()`)
  await sleep(60)
}
check('交付完成后离线可查 3 段', (await page.evaluate(`document.querySelector('#offline-count').textContent`)) === '3')

// 网络层真实断网后整页重载
await page.send('Network.emulateNetworkConditions', {
  offline: true,
  latency: 0,
  downloadThroughput: 0,
  uploadThroughput: 0,
})
await page.send('Page.reload', { ignoreCache: false })
await sleep(1500)

// 页面由 SW 外壳离线提供，脚本仍能执行
const title = await page.evaluate(`document.querySelector('h1').textContent`).catch(() => 'LOAD-FAILED')
check('断网重载后图册外壳仍可打开（SW 生效）', title === '现场路线图册', title)

const offlineCount = await page.evaluate(`document.querySelector('#offline-count').textContent`)
check('断网重开后离线可查仍为 3 段（localStorage 持久）', offlineCount === '3', offlineCount)

// 离线查阅剖面，确认仍是交付版 1.0.0
await page.evaluate(`document.querySelector('#offline-view').click()`)
await sleep(200)
const tag = await page.evaluate(`document.querySelector('.version-tag').textContent`)
check('断网离线查阅显示离线件 1.0.0', tag.includes('离线件') && tag.includes('1.0.0'), tag)
const ridge = await page.evaluate(`document.querySelector('[data-testid="profile-segment-ridge"] span').textContent`)
check('断网离线山脊剖面为旧版里程', ridge === '238 至 351 米', ridge)

// 断网期间在线查阅应被业务层拒绝
await page.evaluate(`document.querySelector('#online-view').click()`)
await sleep(150)
const msg = await page.evaluate(`document.querySelector('#desk-message').textContent`)
check('断网时在线查阅被拒绝并提示走离线', msg.includes('断网'), msg)

page.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项`)
process.exit(failed.length ? 1 : 0)
