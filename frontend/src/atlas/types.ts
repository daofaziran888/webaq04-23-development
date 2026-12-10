/** 图册离线交付领域的记录与回执类型。 */

/** 单段沿线剖面（按版次冻结，内容指纹随版次变化）。 */
export type RouteSegment = {
  key: string
  name: string
  startMeter: number
  finishMeter: number
  routeVersion: string
  contentHash: string
}

/** 一条路线在某一版次下的完整三段剖面。 */
export type RouteEdition = {
  routeId: string
  routeName: string
  version: string
  issuedAt: string
  manifestHash: string
  segments: RouteSegment[]
}

/** 离线交付回执：只记录指纹与版次，恢复时据此验明正身，绝不允许串到新版。 */
export type DeliveryReceipt = {
  receiptId: string
  routeId: string
  routeName: string
  version: string
  manifestHash: string
  segmentCount: number
  segmentHashes: string[]
  createdAt: string
}

/** 已请求的离线交付件：回执 + 冻结版剖面 + 分段下载进度。 */
export type OfflinePackage = {
  receipt: DeliveryReceipt
  edition: RouteEdition
  downloadedHashes: string[]
  completed: boolean
}

/** 现场在办材料（R-23A 旧确认 / R-23B 换版待办）。 */
export type FieldCase = {
  caseNo: string
  routeId: string
  title: string
  status: '待确认' | '已确认'
  receiptId?: string
  anchoredVersion?: string
  sourceCaseNo?: string
  targetVersion?: string
  confirmedAt?: string
}

/** 办资格核对结论。 */
export type EligibilityResult = {
  eligible: boolean
  receiptId?: string
  version?: string
  reason: string
}

/** 服务动作统一返回。 */
export type ActionOutcome<T> = {
  ok: boolean
  message: string
  data?: T
}
