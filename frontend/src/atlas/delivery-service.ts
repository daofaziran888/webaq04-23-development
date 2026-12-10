import { BEILING_ROUTE_ID, createNextEdition, findEdition, latestEdition } from './catalog'
import { catalogFromState, offlineState, persist, resetOfflineStore } from './offline-store'
import type {
  ActionOutcome,
  DeliveryReceipt,
  EligibilityResult,
  FieldCase,
  OfflinePackage,
  RouteEdition,
} from './types'

// 允许测试注入固定时钟；生产环境始终取当前时间。
let clock = () => new Date().toISOString()
export function setClock(impl: () => string): void {
  clock = impl
}

function state() {
  return offlineState()
}

function fail<T>(message: string): ActionOutcome<T> {
  return { ok: false, message }
}

function findPackage(receiptId: string): OfflinePackage | undefined {
  return state().packages.find((item) => item.receipt.receiptId === receiptId)
}

/** 校验交付件内冻结剖面与回执指纹是否仍是同一版，任一不符即判失效。 */
export function verifyPackageIntegrity(pkg: OfflinePackage): boolean {
  const { receipt, edition } = pkg
  if (edition.version !== receipt.version) return false
  if (edition.manifestHash !== receipt.manifestHash) return false
  const hashes = edition.segments.map((segment) => segment.contentHash)
  if (hashes.length !== receipt.segmentHashes.length) return false
  return hashes.every((hash) => receipt.segmentHashes.includes(hash))
}

// ============================================================
// 线上目录查阅
// ============================================================

export function onlineEditions(): RouteEdition[] {
  return catalogFromState().editions
}

export function onlineLatestEdition(): RouteEdition {
  return latestEdition(catalogFromState())
}

/** 模拟线上路线换版：目录新增一版，已经发出去的离线件完全不受影响。 */
export function publishNextEdition(issuedAt: string = clock()): RouteEdition {
  const next = createNextEdition(onlineLatestEdition(), issuedAt)
  const current = state()
  persist({ ...current, editions: [...current.editions, next] })
  return next
}

// ============================================================
// 离线交付：请求 → 分段下载（可中断）→ 回执恢复
// ============================================================

/** 巡线员在图册选中山脊并请求离线交付：按线上当前版次冻结一份交付件并开出回执。 */
export function requestDelivery(routeId: string = BEILING_ROUTE_ID): ActionOutcome<OfflinePackage> {
  const catalog = catalogFromState()
  const edition = findEdition(catalog, latestEdition(catalog).version)
  if (!edition || edition.routeId !== routeId) {
    return fail(`路线目录中没有可离线交付的路线 ${routeId}`)
  }
  const current = state()
  const seq = current.receiptSeq + 1
  const receipt: DeliveryReceipt = {
    receiptId: `DLV-${String(seq).padStart(4, '0')}`,
    routeId: edition.routeId,
    routeName: edition.routeName,
    version: edition.version,
    manifestHash: edition.manifestHash,
    segmentCount: edition.segments.length,
    segmentHashes: edition.segments.map((segment) => segment.contentHash),
    createdAt: clock(),
  }
  const pkg: OfflinePackage = {
    receipt,
    edition: JSON.parse(JSON.stringify(edition)) as RouteEdition,
    downloadedHashes: [],
    completed: false,
  }
  persist({ ...current, packages: [...current.packages, pkg], receiptSeq: seq })
  return { ok: true, message: `已开出离线交付回执 ${receipt.receiptId}，冻结版次 ${edition.version}`, data: pkg }
}

/** 逐段下载：只从交付件自身的冻结剖面取内容，绝不回线上目录拉新版。 */
export function markSegmentDownloaded(receiptId: string, segmentHash: string): ActionOutcome<OfflinePackage> {
  const pkg = findPackage(receiptId)
  if (!pkg) return fail(`没有找到回执 ${receiptId} 对应的离线交付件`)
  if (pkg.completed) return fail('该交付件已下载完成，无需重复下载')
  if (!pkg.receipt.segmentHashes.includes(segmentHash)) {
    return fail('下载段与回执清单不符，已拒绝写入，避免串入其它版次内容')
  }
  if (pkg.downloadedHashes.includes(segmentHash)) {
    return { ok: true, message: '该段此前已下载，保持原内容', data: pkg }
  }
  const next: OfflinePackage = { ...pkg, downloadedHashes: [...pkg.downloadedHashes, segmentHash] }
  replacePackage(next)
  return { ok: true, message: '已下载一段，可随时中断后凭回执恢复', data: next }
}

/** 下载中断：直接保留半成品交付件，模拟网络断开。 */
export function interruptDownload(receiptId: string): ActionOutcome<OfflinePackage> {
  const pkg = findPackage(receiptId)
  if (!pkg) return fail(`没有找到回执 ${receiptId} 对应的离线交付件`)
  if (pkg.completed) return fail('该交付件已完成，不存在中断中的下载')
  return { ok: true, message: `下载已中断，已下载 ${pkg.downloadedHashes.length}/${pkg.receipt.segmentCount} 段`, data: pkg }
}

export function completeDelivery(receiptId: string): ActionOutcome<OfflinePackage> {
  const pkg = findPackage(receiptId)
  if (!pkg) return fail(`没有找到回执 ${receiptId} 对应的离线交付件`)
  if (pkg.completed) return { ok: true, message: '交付件此前已完成', data: pkg }
  const all = pkg.receipt.segmentHashes.every((hash) => pkg.downloadedHashes.includes(hash))
  if (!all) {
    return fail(`三段尚未下载齐全（${pkg.downloadedHashes.length}/${pkg.receipt.segmentCount}），不能完成交付`)
  }
  if (!verifyPackageIntegrity(pkg)) return fail('交付件内容与回执指纹不一致，禁止完成')
  const next: OfflinePackage = { ...pkg, completed: true }
  replacePackage(next)
  return { ok: true, message: `离线交付完成，回执 ${receiptId} 可离线核对 ${next.receipt.segmentCount} 段路线`, data: next }
}

/**
 * 按原交付回执恢复下载。
 * 关键不变量：恢复只认回执里的版次与指纹，线上后来是否换版完全不参与；
 * 剩余段从交付件冻结副本补齐，恢复后必须与回执逐指纹一致。
 */
export function resumeDelivery(receiptId: string): ActionOutcome<OfflinePackage> {
  const pkg = findPackage(receiptId)
  if (!pkg) return fail(`回执 ${receiptId} 已失效：找不到对应交付件，无法恢复`)
  if (!verifyPackageIntegrity(pkg)) {
    return fail(`回执 ${receiptId} 与交付件内容指纹不一致，拒绝恢复，防止接到其它版次`)
  }
  const onlineVersion = onlineLatestEdition().version
  if (onlineVersion !== pkg.receipt.version) {
    // 仅提示，绝不切换：恢复目标恒为回执版次。
  }
  const downloaded = new Set(pkg.downloadedHashes)
  for (const segment of pkg.edition.segments) {
    if (!downloaded.has(segment.contentHash)) downloaded.add(segment.contentHash)
  }
  const restored: OfflinePackage = {
    ...pkg,
    downloadedHashes: pkg.edition.segments.map((segment) => segment.contentHash),
    completed: false,
  }
  if (!verifyPackageIntegrity(restored)) {
    return fail('恢复后的段集合与回执清单不符，已中止')
  }
  replacePackage(restored)
  const done = completeDelivery(receiptId)
  if (!done.ok || !done.data) return fail(done.message)
  const suffix =
    onlineVersion !== pkg.receipt.version
      ? `；线上已更新到 ${onlineVersion}，本回执仍钉在 ${pkg.receipt.version}`
      : ''
  return { ok: true, message: `已按回执 ${receiptId} 恢复同一版交付件${suffix}`, data: done.data }
}

function replacePackage(next: OfflinePackage): void {
  const current = state()
  const packages = current.packages.map((item) =>
    item.receipt.receiptId === next.receipt.receiptId ? next : item,
  )
  persist({ ...current, packages })
}

export function listPackages(): OfflinePackage[] {
  return state().packages.map((item) => JSON.parse(JSON.stringify(item)) as OfflinePackage)
}

export function listReceipts(): DeliveryReceipt[] {
  return listPackages().map((item) => item.receipt)
}

// ============================================================
// 离线查阅：断网后能核对几段
// ============================================================

function completedPackages(routeId: string = BEILING_ROUTE_ID): OfflinePackage[] {
  return listPackages().filter((item) => item.completed && item.receipt.routeId === routeId)
}

/** 断网打开图册时读取的离线剖面；未完成任何交付时返回 null（可查 0 段）。 */
export function openOfflineProfile(routeId: string = BEILING_ROUTE_ID): OfflinePackage | null {
  const done = completedPackages(routeId)
  if (!done.length) return null
  // 最近完成的一份作为默认离线件，旧件仍全部保留可辨认。
  return done[done.length - 1]
}

/** 离线可查的剖面段数：未请求交付为 0，交付完成后为回执里的 3 段。 */
export function offlineSegmentCount(routeId: string = BEILING_ROUTE_ID): number {
  const profile = openOfflineProfile(routeId)
  return profile ? profile.receipt.segmentCount : 0
}

/**
 * 凭段指纹辨认它属于哪份离线交付件。
 * 换版后旧段指纹在新交付件里查不到，保证旧现场记录不会被接到新版路线。
 */
export function identifyOfflinePackage(segmentHash: string): OfflinePackage | null {
  const hit = listPackages().find(
    (item) => item.completed && item.edition.segments.some((segment) => segment.contentHash === segmentHash),
  )
  return hit ?? null
}

// ============================================================
// 在办材料：R-23A 旧现场确认 / R-23B 换版待办与办资格
// ============================================================

/** 现场已持旧山脊剖面完成的确认（R-23A）：锚定当时那份旧回执。 */
export function recordFieldConfirmation(input: {
  caseNo: string
  receiptId: string
  title?: string
}): ActionOutcome<FieldCase> {
  const pkg = findPackage(input.receiptId)
  if (!pkg) return fail(`回执 ${input.receiptId} 不存在，无法登记现场确认`)
  if (!pkg.completed) return fail('回执对应的离线交付尚未完成，不能作为现场确认依据')
  const current = state()
  if (current.cases.some((item) => item.caseNo === input.caseNo)) {
    return fail(`在办材料 ${input.caseNo} 已存在，不能重复登记`)
  }
  const fieldCase: FieldCase = {
    caseNo: input.caseNo,
    routeId: pkg.receipt.routeId,
    title: input.title ?? `${pkg.receipt.routeName}现场剖面确认`,
    status: '已确认',
    receiptId: pkg.receipt.receiptId,
    anchoredVersion: pkg.receipt.version,
    confirmedAt: clock(),
  }
  persist({ ...current, cases: [...current.cases, fieldCase] })
  return { ok: true, message: `${input.caseNo} 已凭旧版回执 ${input.receiptId} 完成现场确认`, data: fieldCase }
}

/** 经办人从同一路线另开一笔换版材料（R-23B）：未领取、未确认，不产生办资格。 */
export function openVersionChangeCase(input: {
  caseNo: string
  sourceCaseNo: string
  title?: string
}): ActionOutcome<FieldCase> {
  const current = state()
  const source = current.cases.find((item) => item.caseNo === input.sourceCaseNo)
  if (!source) return fail(`源材料 ${input.sourceCaseNo} 不存在，不能另开换版材料`)
  if (current.cases.some((item) => item.caseNo === input.caseNo)) {
    return fail(`在办材料 ${input.caseNo} 已存在`)
  }
  const targetVersion = onlineLatestEdition().version
  if (targetVersion === source.anchoredVersion) {
    return fail('线上路线尚未换版，没有可确认的新版剖面')
  }
  const fieldCase: FieldCase = {
    caseNo: input.caseNo,
    routeId: source.routeId,
    title: input.title ?? `${source.routeId} 换版材料`,
    status: '待确认',
    sourceCaseNo: input.sourceCaseNo,
    targetVersion,
  }
  persist({ ...current, cases: [...current.cases, fieldCase] })
  return { ok: true, message: `已另开 ${input.caseNo}，等待确认换版到 ${targetVersion}`, data: fieldCase }
}

/**
 * 单独确认 R-23B 的换版：必须出示与目标版次一致的新版交付回执。
 * 旧版回执会因版次不符被拒，从源头杜绝把旧确认接到新版路线。
 */
export function confirmVersionChange(caseNo: string, receiptId: string): ActionOutcome<FieldCase> {
  const current = state()
  const target = current.cases.find((item) => item.caseNo === caseNo)
  if (!target) return fail(`在办材料 ${caseNo} 不存在`)
  if (target.status === '已确认') return fail(`${caseNo} 已确认，不能重复确认`)
  const pkg = findPackage(receiptId)
  if (!pkg) return fail(`回执 ${receiptId} 不存在`)
  if (!pkg.completed) return fail('回执对应的离线交付尚未完成，不能据此确认换版')
  if (pkg.receipt.version !== target.targetVersion) {
    return fail(
      `回执版次 ${pkg.receipt.version} 与 ${caseNo} 目标版次 ${target.targetVersion} 不符，旧回执不能办理换版`,
    )
  }
  const confirmed: FieldCase = {
    ...target,
    status: '已确认',
    receiptId: pkg.receipt.receiptId,
    anchoredVersion: pkg.receipt.version,
    confirmedAt: clock(),
  }
  persist({
    ...current,
    cases: current.cases.map((item) => (item.caseNo === caseNo ? confirmed : item)),
  })
  return { ok: true, message: `${caseNo} 已确认换版并取得新版回执 ${receiptId}`, data: confirmed }
}

/** 验收口径：只有已确认且绑定了完整交付回执的材料才有办资格。 */
export function caseEligibility(caseNo: string): EligibilityResult {
  const target = state().cases.find((item) => item.caseNo === caseNo)
  if (!target) return { eligible: false, reason: `在办材料 ${caseNo} 不存在` }
  if (target.status !== '已确认') {
    return { eligible: false, reason: `${caseNo} 尚未确认换版，新离线件未产生办资格` }
  }
  if (!target.receiptId) return { eligible: false, reason: `${caseNo} 缺少交付回执，无办资格` }
  const pkg = findPackage(target.receiptId)
  if (!pkg) return { eligible: false, reason: `${caseNo} 绑定的回执已找不到对应离线件` }
  if (!pkg.completed) return { eligible: false, reason: `${caseNo} 的离线交付未完成，无办资格` }
  if (!verifyPackageIntegrity(pkg)) return { eligible: false, reason: `${caseNo} 的离线件指纹校验失败` }
  return {
    eligible: true,
    receiptId: target.receiptId,
    version: target.anchoredVersion,
    reason: `${caseNo} 可凭回执 ${target.receiptId}（版次 ${target.anchoredVersion}）办理`,
  }
}

/**
 * 工作台核对在办材料：永远从材料自己锚定的回执取离线件，
 * 即使线上已换版，R-23A 这类旧确认仍打开同一旧离线件。
 */
export function verifyFieldMaterial(caseNo: string): ActionOutcome<{ fieldCase: FieldCase; pkg: OfflinePackage }> {
  const target = state().cases.find((item) => item.caseNo === caseNo)
  if (!target) return fail(`在办材料 ${caseNo} 不存在`)
  if (!target.receiptId) {
    return fail(`${caseNo} 尚未绑定交付回执（${target.status}），暂无可核对的离线件`)
  }
  const pkg = findPackage(target.receiptId)
  if (!pkg) return fail(`${caseNo} 锚定的回执 ${target.receiptId} 已找不到离线件`)
  if (!verifyPackageIntegrity(pkg)) return fail(`${caseNo} 的离线件与回执指纹不符，拒绝核对`)
  const onlineVersion = onlineLatestEdition().version
  const suffix =
    onlineVersion !== pkg.receipt.version
      ? `；线上现为 ${onlineVersion}，本材料仍按回执钉在 ${pkg.receipt.version}`
      : ''
  return {
    ok: true,
    message: `已打开 ${caseNo} 锚定的离线件（${pkg.receipt.segmentCount} 段）${suffix}`,
    data: { fieldCase: JSON.parse(JSON.stringify(target)) as FieldCase, pkg },
  }
}

export function listCases(): FieldCase[] {
  return state().cases.map((item) => JSON.parse(JSON.stringify(item)) as FieldCase)
}

/** 测试与重置：清空离线交付档案，回到只有 v1 线上版次的初始状态。 */
export function resetAtlasService(): void {
  resetOfflineStore()
  clock = () => new Date().toISOString()
}
