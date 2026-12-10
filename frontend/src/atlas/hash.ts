import type { RouteEdition, RouteSegment } from './types'

/**
 * 确定性内容指纹。
 *
 * 不用 SubtleCrypto：它在断网或非安全上下文（http://127.0.0.1 以外的局域网地址）
 * 可能不可用，而且返回 Promise。FNV-1a 32 位是纯函数，同内容永远同指纹，
 * 足以在离线图册里区分同一交付件与换版后的新内容。
 */
export function stableHash(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 对任意可序列化值做规范序列化后取指纹（对象键排序，避免键序差异）。 */
export function canonicalHash(value: unknown): string {
  return stableHash(canonicalStringify(value))
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalStringify(item)}`).join(',')}}`
}

/** 单段剖面指纹：里程桩、名称、版次任何一项变化都会换指纹。 */
export function fingerprintSegment(segment: Omit<RouteSegment, 'contentHash'>): string {
  return canonicalHash({
    key: segment.key,
    name: segment.name,
    startMeter: segment.startMeter,
    finishMeter: segment.finishMeter,
    routeVersion: segment.routeVersion,
  })
}

/** 整版交付清单指纹：由三段剖面指纹按序组成，任一段换版整单指纹即变。 */
export function fingerprintEdition(edition: Pick<RouteEdition, 'routeId' | 'version' | 'segments'>): string {
  return stableHash(
    [edition.routeId, edition.version, ...edition.segments.map((segment) => segment.contentHash)].join('|'),
  )
}
