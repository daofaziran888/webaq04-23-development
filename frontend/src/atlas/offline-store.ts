import { createV1Edition, type RouteCatalog } from './catalog'
import type { FieldCase, OfflinePackage, RouteEdition } from './types'

// 与工作台业务数据分键：图册离线交付有自己的版次与回执档案。
const STORAGE_KEY = 'fiber-patrol-desk:atlas-offline'

export type OfflineState = {
  editions: RouteEdition[]
  packages: OfflinePackage[]
  cases: FieldCase[]
  receiptSeq: number
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function seedState(): OfflineState {
  return {
    editions: [createV1Edition()],
    packages: [],
    cases: [],
    receiptSeq: 0,
  }
}

function readStorage(): OfflineState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return seedState()
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    const seeded = seedState()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded))
    return seeded
  }
  try {
    const parsed = JSON.parse(raw) as Partial<OfflineState>
    return {
      editions: Array.isArray(parsed.editions) && parsed.editions.length ? parsed.editions : [createV1Edition()],
      packages: Array.isArray(parsed.packages) ? parsed.packages : [],
      cases: Array.isArray(parsed.cases) ? parsed.cases : [],
      receiptSeq: typeof parsed.receiptSeq === 'number' ? parsed.receiptSeq : 0,
    }
  } catch {
    const seeded = seedState()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded))
    return seeded
  }
}

let cache: OfflineState | null = null

export function offlineState(): OfflineState {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function persist(state: OfflineState = offlineState()): void {
  cache = state
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }
}

export function catalogFromState(state: OfflineState = offlineState()): RouteCatalog {
  return { editions: clone(state.editions) }
}

/** 测试与「回到初始」场景：清掉全部离线交付档案，只留 v1 线上版次。 */
export function resetOfflineStore(): OfflineState {
  const seeded = seedState()
  persist(seeded)
  return clone(seeded)
}

export function storageKey(): string {
  return STORAGE_KEY
}
