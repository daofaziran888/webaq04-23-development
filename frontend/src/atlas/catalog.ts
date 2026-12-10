import { fingerprintEdition, fingerprintSegment } from './hash'
import type { RouteEdition, RouteSegment } from './types'

/** 北岭步道路线编号：现场图册与工作台都围绕它交付。 */
export const BEILING_ROUTE_ID = 'BEILING-TRAIL'
export const BEILING_ROUTE_NAME = '北岭步道'

type SegmentSpec = { key: string; name: string; startMeter: number; finishMeter: number }

/** v1 三段观察路线的原始剖面（现场已持旧件、并据此确认 R-23A 的那一版）。 */
const V1_SEGMENTS: SegmentSpec[] = [
  { key: 'north-slope', name: '北坡', startMeter: 116, finishMeter: 238 },
  { key: 'ridge', name: '山脊', startMeter: 238, finishMeter: 351 },
  { key: 'east-valley', name: '东谷', startMeter: 351, finishMeter: 127 },
]

const V1_EDITION_TIME = '2026-11-02T08:30:00.000Z'

/** 把版次号末位 +1：1.0.0 -> 1.0.1，用于线上换版。 */
export function bumpVersion(version: string): string {
  const parts = version.split('.')
  const last = Number(parts[parts.length - 1])
  parts[parts.length - 1] = String(Number.isFinite(last) ? last + 1 : 1)
  return parts.join('.')
}

function buildSegments(specs: SegmentSpec[], version: string): RouteSegment[] {
  return specs.map((spec) => {
    const segment = { ...spec, routeVersion: version }
    return { ...segment, contentHash: fingerprintSegment(segment) }
  })
}

function buildEdition(version: string, issuedAt: string, specs: SegmentSpec[]): RouteEdition {
  const segments = buildSegments(specs, version)
  const edition: RouteEdition = {
    routeId: BEILING_ROUTE_ID,
    routeName: BEILING_ROUTE_NAME,
    version,
    issuedAt,
    manifestHash: '',
    segments,
  }
  edition.manifestHash = fingerprintEdition(edition)
  return edition
}

/** 出厂的 v1 路线版次（与示例数据播种语义一致，首次打开即可用）。 */
export function createV1Edition(issuedAt: string = V1_EDITION_TIME): RouteEdition {
  return buildEdition('1.0.0', issuedAt, V1_SEGMENTS)
}

/**
 * 线上换版：仅山脊剖面调整（里程桩变化），北坡、东谷保持原桩位，
 * 但三段都会携带新版次号，因此三段指纹与整单指纹全部变化。
 */
export function createNextEdition(current: RouteEdition, issuedAt: string): RouteEdition {
  const version = bumpVersion(current.version)
  const specs: SegmentSpec[] = current.segments.map((segment) => ({
    key: segment.key,
    name: segment.name,
    startMeter: segment.startMeter,
    finishMeter: segment.finishMeter,
  }))
  const ridge = specs.find((spec) => spec.key === 'ridge')
  if (ridge) {
    // 山脊改线：终点外移 24 米，形成与旧版不同的剖面。
    ridge.finishMeter += 24
  }
  return buildEdition(version, issuedAt, specs)
}

/** 目录当前对外的路线版次列表，数组末尾即线上最新版。 */
export type RouteCatalog = {
  editions: RouteEdition[]
}

export function createCatalog(initial: RouteEdition = createV1Edition()): RouteCatalog {
  return { editions: [initial] }
}

export function latestEdition(catalog: RouteCatalog): RouteEdition {
  const edition = catalog.editions[catalog.editions.length - 1]
  if (!edition) throw new Error('路线目录为空，没有可交付的版次')
  return edition
}

export function findEdition(catalog: RouteCatalog, version: string): RouteEdition | undefined {
  return catalog.editions.find((edition) => edition.version === version)
}
