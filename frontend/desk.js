import { renderProfile } from './profile.js'
import {
  completeDelivery,
  interruptDownload,
  listPackages,
  markSegmentDownloaded,
  offlineSegmentCount,
  onlineLatestEdition,
  openOfflineProfile,
  requestDelivery,
  resumeDelivery,
} from './src/atlas/index.ts'

// 断网判定同时采信浏览器真实联网状态与手动模拟：
// 真实断网（navigator.onLine=false，整页重载后仍成立）或手动模拟任一命中即视为离线。
let offline = typeof navigator !== 'undefined' && navigator.onLine === false
let selectedKey = 'ridge'
let activeReceiptId = null

const $ = (selector) => document.querySelector(selector)

const elements = {
  netStatus: $('#net-status'),
  netToggle: $('#net-toggle'),
  message: $('#desk-message'),
  picker: $('#segment-picker'),
  onlineView: $('#online-view'),
  requestDelivery: $('#request-delivery'),
  interrupt: $('#interrupt-download'),
  resume: $('#resume-download'),
  receiptBox: $('#receipt-box'),
  downloadList: $('#download-list'),
  offlineView: $('#offline-view'),
  offlineCount: $('#offline-count'),
  profile: $('#profile'),
}

function announce(text, isError = false) {
  elements.message.textContent = text
  elements.message.classList.toggle('error-text', isError)
}

function isOffline() {
  return offline || (typeof navigator !== 'undefined' && navigator.onLine === false)
}

function refreshNetStatus() {
  const disconnected = isOffline()
  elements.netStatus.textContent = disconnected ? '已断网' : '联网中'
  elements.netStatus.dataset.online = String(!disconnected)
  elements.netToggle.textContent = offline ? '恢复联网（模拟）' : '模拟断网'
}

function latestPackage() {
  if (!activeReceiptId) return null
  return listPackages().find((item) => item.receipt.receiptId === activeReceiptId) ?? null
}

function renderPicker() {
  const edition = onlineLatestEdition()
  elements.picker.replaceChildren()
  for (const segment of edition.segments) {
    const label = document.createElement('label')
    label.className = 'segment-option'
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'atlas-segment'
    radio.value = segment.key
    radio.dataset.testid = `pick-${segment.key}`
    radio.checked = segment.key === selectedKey
    radio.addEventListener('change', () => {
      selectedKey = segment.key
    })
    const text = document.createElement('span')
    text.textContent = `${segment.name}（${segment.startMeter}-${segment.finishMeter} 米）`
    label.append(radio, text)
    elements.picker.append(label)
  }
}

function renderReceipt() {
  const pkg = latestPackage()
  if (!pkg) {
    elements.receiptBox.hidden = true
    elements.receiptBox.replaceChildren()
    elements.interrupt.disabled = true
    elements.resume.disabled = true
    return
  }
  const { receipt } = pkg
  elements.receiptBox.hidden = false
  elements.receiptBox.replaceChildren()
  const lines = [
    ['回执编号', receipt.receiptId],
    ['路线', `${receipt.routeName}（${receipt.routeId}）`],
    ['冻结版次', receipt.version],
    ['整单指纹', receipt.manifestHash],
    ['段数', String(receipt.segmentCount)],
    ['状态', pkg.completed ? '下载完成' : `下载中 ${pkg.downloadedHashes.length}/${receipt.segmentCount}`],
  ]
  const title = document.createElement('h3')
  title.textContent = '离线交付回执'
  elements.receiptBox.append(title)
  const dl = document.createElement('dl')
  dl.className = 'receipt-list'
  for (const [label, value] of lines) {
    const dt = document.createElement('dt')
    dt.textContent = label
    const dd = document.createElement('dd')
    dd.textContent = value
    dd.dataset.testid = `receipt-${label}`
    dl.append(dt, dd)
  }
  elements.receiptBox.append(dl)

  elements.interrupt.disabled = isOffline() || pkg.completed
  // 只要交付未完成就允许凭回执恢复（联网、断网都从冻结副本补齐）；完成后无需恢复。
  elements.resume.disabled = pkg.completed
  renderDownloadList(pkg)
}

function renderDownloadList(pkg) {
  elements.downloadList.replaceChildren()
  for (const segment of pkg.edition.segments) {
    const row = document.createElement('div')
    row.className = 'download-row'
    row.dataset.testid = `download-row-${segment.key}`
    const info = document.createElement('span')
    const got = pkg.downloadedHashes.includes(segment.contentHash)
    info.textContent = `${segment.name} · 版次 ${segment.routeVersion} · ${got ? '已下载' : '未下载'}`
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'btn'
    button.dataset.testid = `download-${segment.key}`
    button.textContent = got ? '已入离线件' : '下载本段'
    button.disabled = got || pkg.completed || isOffline()
    button.addEventListener('click', () => {
      const result = markSegmentDownloaded(pkg.receipt.receiptId, segment.contentHash)
      if (!result.ok) {
        announce(result.message, true)
        return
      }
      announce(result.message)
      maybeAutoComplete(pkg.receipt.receiptId)
      renderReceipt()
      refreshOfflineCount()
    })
    row.append(info, button)
    elements.downloadList.append(row)
  }
}

function maybeAutoComplete(receiptId) {
  const current = listPackages().find((item) => item.receipt.receiptId === receiptId)
  if (current && !current.completed && current.downloadedHashes.length === current.receipt.segmentCount) {
    const done = completeDelivery(receiptId)
    announce(done.message, !done.ok)
  }
}

function refreshOfflineCount() {
  elements.offlineCount.textContent = String(offlineSegmentCount())
}

function handleOnlineView() {
  if (isOffline()) {
    announce('当前已断网，无法在线查阅；请改用下方离线查阅。', true)
    renderProfile(elements.profile, { emptyText: '断网状态下没有可用的在线剖面', offline: true })
    return
  }
  const edition = onlineLatestEdition()
  renderProfile(elements.profile, {
    title: '在线查阅 · 沿线剖面',
    edition,
    highlightKey: selectedKey,
    offline: false,
  })
  announce(`已按需打开线上当前版 ${edition.version}，未生成任何离线交付件。`)
}

function handleRequestDelivery() {
  if (isOffline()) {
    announce('断网状态不能请求新的离线交付，请先恢复联网。', true)
    return
  }
  const result = requestDelivery()
  if (!result.ok || !result.data) {
    announce(result.message, true)
    return
  }
  activeReceiptId = result.data.receipt.receiptId
  announce(result.message)
  renderReceipt()
  refreshOfflineCount()
}

function handleInterrupt() {
  const pkg = latestPackage()
  if (!pkg) {
    announce('还没有进行中的离线交付。', true)
    return
  }
  const result = interruptDownload(pkg.receipt.receiptId)
  announce(result.ok ? result.message : result.message, !result.ok)
  renderReceipt()
}

function handleResume() {
  const pkg = latestPackage()
  if (!pkg) {
    announce('没有可恢复的交付回执。', true)
    return
  }
  const result = resumeDelivery(pkg.receipt.receiptId)
  if (!result.ok) {
    announce(result.message, true)
    renderReceipt()
    return
  }
  announce(result.message)
  renderReceipt()
  refreshOfflineCount()
}

function handleOfflineView() {
  const offlinePkg = openOfflineProfile()
  if (!offlinePkg) {
    renderProfile(elements.profile, {
      emptyText: '当前没有完成的离线交付件，离线可查路线为 0 段',
      offline: true,
    })
    announce('未取得离线交付回执，断网可查路线为 0 段。', true)
    refreshOfflineCount()
    return
  }
  renderProfile(elements.profile, {
    title: '离线查阅 · 交付回执钉住的剖面',
    edition: offlinePkg.edition,
    highlightKey: selectedKey,
    offline: true,
  })
  announce(
    `已按回执 ${offlinePkg.receipt.receiptId} 打开版次 ${offlinePkg.receipt.version} 的 ${offlinePkg.receipt.segmentCount} 段路线。`,
  )
  refreshOfflineCount()
}

function bind() {
  elements.netToggle.addEventListener('click', () => {
    offline = !offline
    refreshNetStatus()
    renderReceipt()
    announce(isOffline() ? '已进入断网状态：仅离线交付件可查。' : '已恢复联网。')
  })
  // 真实网络变化（含 CDP/浏览器层断网）即时反映到图册。
  window.addEventListener('online', () => {
    refreshNetStatus()
    renderReceipt()
  })
  window.addEventListener('offline', () => {
    refreshNetStatus()
    renderReceipt()
    announce('检测到网络已断开，在线查阅停用，请使用离线交付件。', true)
  })
  elements.onlineView.addEventListener('click', handleOnlineView)
  elements.requestDelivery.addEventListener('click', handleRequestDelivery)
  elements.interrupt.addEventListener('click', handleInterrupt)
  elements.resume.addEventListener('click', handleResume)
  elements.offlineView.addEventListener('click', handleOfflineView)
}

function selectActivePackage() {
  const packages = listPackages()
  if (!packages.length) {
    activeReceiptId = null
    return
  }
  // 重开图册优先回到未完成的在途交付，否则展示最近一份，保证原回执可继续恢复/核对。
  const inProgress = packages.find((item) => !item.completed)
  activeReceiptId = (inProgress ?? packages[packages.length - 1]).receipt.receiptId
}

function init() {
  refreshNetStatus()
  renderPicker()
  selectActivePackage()
  renderReceipt()
  refreshOfflineCount()
  bind()
}

// 仅生产构建注册离线外壳；dev server 下不启用，避免缓存干扰开发。
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // 注册失败不影响图册主体功能，离线交付件本身保存在 localStorage。
    })
  })
}

init()
