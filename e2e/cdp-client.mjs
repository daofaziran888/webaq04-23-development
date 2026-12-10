/**
 * 现场图册离线交付 — 生产构建端到端验证（无头 Chromium + CDP）。
 * 全程只用真实页面按钮与 DOM 断言，不直接 import 业务模块。
 */
import { mkdirSync, writeFileSync } from 'node:fs'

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
  function send(method, params = {}) {
    const messageId = ++id
    return new Promise((resolve) => {
      pending.set(messageId, resolve)
      ws.send(JSON.stringify({ id: messageId, method, params }))
    })
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.result.exceptionDetails) {
      const detail = result.result.exceptionDetails
      throw new Error(`页面异常: ${detail.text} ${JSON.stringify(detail.exception?.value ?? '')}`)
    }
    return result.result.result?.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  return {
    ws,
    send,
    evaluate,
    async navigate(url) {
      await send('Page.navigate', { url })
      await new Promise((resolve) => setTimeout(resolve, 1200))
    },
    close: () => ws.close(),
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const click = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const text = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`)

async function main() {
  const page = await newPage()
  const results = []
  const check = (name, condition, detail = '') => {
    results.push({ name, ok: Boolean(condition), detail })
    console.log(`${condition ? 'PASS' : 'FAIL'} - ${name}${detail ? ` | ${detail}` : ''}`)
  }

  // ========== 场景 1：首次打开未交付，按需在线可查、离线 0 段 ==========
  await page.navigate('http://127.0.0.1:4173/desk.html')
  check('首次打开离线可查为 0 段', (await text(page, '#offline-count')) === '0')
  await click(page, '#online-view')
  await sleep(200)
  check('首次打开可按需在线查阅三段', (await page.evaluate(`document.querySelectorAll('.profile-row').length`)) === 3)
  check('在线查阅为线上当前版 1.0.0', (await text(page, '.version-tag')).includes('1.0.0'))

  // ========== 场景 2：请求交付、下载中断、线上换版、按原回执恢复 ==========
  await click(page, '#request-delivery')
  await sleep(200)
  const receiptId = await text(page, '[data-testid="receipt-回执编号"]')
  check('请求后取得回执并冻结 1.0.0', (await text(page, '[data-testid="receipt-冻结版次"]')) === '1.0.0', receiptId)

  await click(page, '[data-testid="download-north-slope"]')
  await click(page, '[data-testid="download-ridge"]')
  await sleep(200)
  await click(page, '#interrupt-download')
  check('下载中断保留 2/3 进度', (await text(page, '[data-testid="receipt-状态"]')).includes('2/3'))

  await click(page, '#net-toggle')
  await sleep(100)
  check('已切换到断网状态', (await text(page, '#net-status')) === '已断网')
  await click(page, '#offline-view')
  await sleep(200)
  check('未完成交付断网可查仍为 0 段', (await text(page, '#offline-count')) === '0')
  await click(page, '#net-toggle')

  // 线上换版：通过工作台真实按钮触发，localStorage 与图册同源共享
  await page.navigate('http://127.0.0.1:4173/atlas-delivery')
  await click(page, '[data-testid="publish-next-edition"]')
  await sleep(200)
  check('工作台显示线上已换版到 1.0.1', (await text(page, '[data-testid="online-version"]')) === '1.0.1')

  // 回到图册：在途交付被自动选中，进度与版次不变
  await page.navigate('http://127.0.0.1:4173/desk.html')
  check('重开图册原交付仍是 2/3 在途', (await text(page, '[data-testid="receipt-状态"]')).includes('2/3'))
  check('原回执仍钉在 1.0.0', (await text(page, '[data-testid="receipt-冻结版次"]')) === '1.0.0')

  await click(page, '#resume-download')
  await sleep(200)
  const resumeMessage = await text(page, '#desk-message')
  check('恢复提示线上已更新但回执钉在 1.0.0', resumeMessage.includes('1.0.0') && resumeMessage.includes('线上已更新'), resumeMessage)

  await click(page, '#net-toggle')
  await click(page, '#offline-view')
  await sleep(200)
  check('完成交付断网可查 3 段', (await text(page, '#offline-count')) === '3')
  const offlineTag = await text(page, '.version-tag')
  check('离线件版次仍为 1.0.0（不串新版）', offlineTag.includes('1.0.0') && offlineTag.includes('离线件'), offlineTag)
  check(
    '离线山脊剖面是旧版里程（238 至 351 米）',
    (await text(page, '[data-testid="profile-segment-ridge"] span')) === '238 至 351 米',
  )
  const oldHashes = await page.evaluate(`[...document.querySelectorAll('.profile-row')].map(r => r.dataset.hash)`)
  await click(page, '#net-toggle')

  // ========== 场景 3：R-23A 旧确认 / R-23B 换版办资格 ==========
  await page.navigate('http://127.0.0.1:4173/atlas-delivery')
  check('工作台离线可查 3 段（旧交付件仍在）', (await text(page, '[data-testid="wb-offline-count"]')) === '3')

  await click(page, '[data-testid="open-r23a"]')
  await sleep(150)
  check(
    'R-23A 已确认且有办资格',
    (await text(page, '[data-testid="case-status-R-23A"]')) === '已确认' &&
      (await text(page, '[data-testid="eligibility-R-23A"]')).includes('有'),
  )

  await click(page, '[data-testid="open-r23b"]')
  await sleep(150)
  check(
    'R-23B 待确认且无办资格',
    (await text(page, '[data-testid="case-status-R-23B"]')) === '待确认' &&
      (await text(page, '[data-testid="eligibility-R-23B"]')).includes('无'),
  )

  await click(page, '[data-testid="verify-case-R-23A"]')
  await sleep(200)
  const verifyVersions = await page.evaluate(
    `[...document.querySelectorAll('[data-testid^="verify-segment-"]')].map(r => r.textContent).join('|')`,
  )
  check('R-23A 核对钉在旧版 1.0.0、不含 1.0.1', verifyVersions.includes('1.0.0') && !verifyVersions.includes('1.0.1'))

  await click(page, '[data-testid="wb-request-delivery"]')
  await sleep(200)
  await click(page, '[data-testid="confirm-r23b"]')
  await sleep(200)
  const r23b = JSON.parse(
    await page.evaluate(
      `JSON.stringify({status: document.querySelector('[data-testid="case-status-R-23B"]').textContent, eligibility: document.querySelector('[data-testid="eligibility-R-23B"]').textContent, row: document.querySelector('[data-testid="case-row-R-23B"]').textContent})`,
    ),
  )
  check('R-23B 确认换版后产生新办资格（1.0.1）', r23b.status === '已确认' && r23b.eligibility.includes('有') && r23b.row.includes('1.0.1'))

  const r23aRow = await text(page, '[data-testid="case-row-R-23A"]')
  check('R-23A 旧确认继续用原回执且仍有资格', r23aRow.includes('1.0.0') && r23aRow.includes('有办资格'))

  const receipts = await page.evaluate(
    `[...document.querySelectorAll('[data-testid^="case-row-"]')].map(r => (r.textContent.match(/DLV-\\d{4}/) || [])[0])`,
  )
  check('R-23A 与 R-23B 绑定不同回执', receipts[0] !== receipts[1], receipts.join(','))

  // ========== 场景 4：旧离线件可辨认，旧指纹不进新版（UI 指纹核对） ==========
  await click(page, '[data-testid="wb-verify-DLV-0001"]')
  await sleep(150)
  const oldVerifiedHashes = await page.evaluate(
    `[...document.querySelectorAll('[data-testid^="verify-segment-"] code')].map(c => c.textContent)`,
  )
  await click(page, '[data-testid="wb-verify-DLV-0002"]')
  await sleep(150)
  const newVerifiedHashes = await page.evaluate(
    `[...document.querySelectorAll('[data-testid^="verify-segment-"] code')].map(c => c.textContent)`,
  )
  const oldRidgeHash = oldHashes[1]
  check('旧山脊指纹仍可在旧交付件（DLV-0001）中辨认', oldVerifiedHashes.includes(oldRidgeHash))
  check('旧山脊指纹不出现在新版交付件（DLV-0002）', !newVerifiedHashes.includes(oldRidgeHash))
  check('新旧两份交付件指纹集合完全不相交', oldVerifiedHashes.every((h) => !newVerifiedHashes.includes(h)))

  page.close()
  const failed = results.filter((r) => !r.ok)
  mkdirSync('/workspace/e2e', { recursive: true })
  writeFileSync('/workspace/e2e/results.json', JSON.stringify(results, null, 2))
  console.log(`\n共 ${results.length} 项，失败 ${failed.length} 项`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(2)
})
