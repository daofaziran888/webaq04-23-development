// @ts-nocheck
/**
 * 图册离线交付 — 验收情景测试
 *
 * 覆盖：
 * 1. 内容指纹：同版同指纹、换版指纹全变、旧段不会接到新版
 * 2. 请求交付与回执：冻结当前版次，三段内容与回执同版
 * 3. 下载中断后按原回执恢复：线上已换版，恢复件仍与回执同版
 * 4. 离线查阅：未请求交付为 0 段，完成交付后可查同版 3 段
 * 5. R-23A 旧确认 / R-23B 换版待办：办资格随确认状态与回执版次而定
 * 6. 旧离线件长期可辨认，旧现场记录不会被接到新版路线
 */

import { beforeEach, describe, expect, it } from 'vitest'

import {
  caseEligibility,
  completeDelivery,
  confirmVersionChange,
  identifyOfflinePackage,
  interruptDownload,
  listPackages,
  markSegmentDownloaded,
  offlineSegmentCount,
  openOfflineProfile,
  onlineLatestEdition,
  openVersionChangeCase,
  publishNextEdition,
  recordFieldConfirmation,
  requestDelivery,
  resumeDelivery,
  resetAtlasService,
  setClock,
  verifyFieldMaterial,
  verifyPackageIntegrity,
} from '@/atlas'
import { bumpVersion, createNextEdition, createV1Edition, fingerprintEdition, stableHash } from '@/atlas'

beforeEach(() => {
  resetAtlasService()
  setClock(() => '2026-12-10T01:00:00.000Z')
})

function downloadAllButOne(receiptId, edition, omitIndex = 2) {
  edition.segments.forEach((segment, index) => {
    if (index === omitIndex) return
    const r = markSegmentDownloaded(receiptId, segment.contentHash)
    expect(r.ok).toBe(true)
  })
}

// ============================================================
// 1. 指纹与版次
// ============================================================

describe('内容指纹与换版', () => {
  it('FNV 指纹稳定且同内容同指纹', () => {
    expect(stableHash('山脊')).toBe(stableHash('山脊'))
    expect(stableHash('山脊')).not.toBe(stableHash('东谷'))
  })

  it('v1 三段剖面各自有独立指纹，整单有清单指纹', () => {
    const v1 = createV1Edition()
    expect(v1.segments).toHaveLength(3)
    expect(new Set(v1.segments.map((s) => s.contentHash)).size).toBe(3)
    expect(v1.manifestHash).toBe(fingerprintEdition(v1))
  })

  it('换版后三段指纹与整单指纹全部变化，即使只改山脊里程桩', () => {
    const v1 = createV1Edition()
    const v2 = createNextEdition(v1, '2026-12-11T00:00:00.000Z')
    expect(v2.version).toBe('1.0.1')
    // 山脊里程桩确实改了
    const v1Ridge = v1.segments.find((s) => s.key === 'ridge')
    const v2Ridge = v2.segments.find((s) => s.key === 'ridge')
    expect(v2Ridge.finishMeter).not.toBe(v1Ridge.finishMeter)
    // 北坡/东谷桩位没变，但版次号变了，指纹仍不同
    v1.segments.forEach((segment, index) => {
      expect(segment.contentHash).not.toBe(v2.segments[index].contentHash)
    })
    expect(v1.manifestHash).not.toBe(v2.manifestHash)
  })

  it('版本号自增 1.0.0 -> 1.0.1 -> 1.0.2', () => {
    expect(bumpVersion('1.0.0')).toBe('1.0.1')
    let edition = createV1Edition()
    edition = createNextEdition(edition, 't1')
    expect(edition.version).toBe('1.0.1')
    edition = createNextEdition(edition, 't2')
    expect(edition.version).toBe('1.0.2')
  })
})

// ============================================================
// 2. 请求离线交付
// ============================================================

describe('请求离线交付并取得回执', () => {
  it('请求后开出回执，回执版次与线上当前版一致，冻结三段', () => {
    const before = onlineLatestEdition()
    const outcome = requestDelivery()
    expect(outcome.ok).toBe(true)
    const pkg = outcome.data
    expect(pkg.receipt.version).toBe(before.version)
    expect(pkg.receipt.segmentCount).toBe(3)
    expect(pkg.receipt.segmentHashes).toHaveLength(3)
    expect(pkg.receipt.manifestHash).toBe(before.manifestHash)
    expect(pkg.completed).toBe(false)
    expect(verifyPackageIntegrity(pkg)).toBe(true)
    // 交付件是冻结副本，与目录对象不是同一引用
    expect(pkg.edition).not.toBe(before)
    expect(pkg.edition.manifestHash).toBe(before.manifestHash)
  })

  it('回执号递增且互不相同', () => {
    const a = requestDelivery().data.receipt.receiptId
    const b = requestDelivery().data.receipt.receiptId
    expect(a).not.toBe(b)
  })

  it('未请求过离线交付时，离线可查段数为 0', () => {
    expect(offlineSegmentCount()).toBe(0)
    expect(openOfflineProfile()).toBeNull()
  })
})

// ============================================================
// 3. 下载中断 + 按回执恢复（线上已换版）
// ============================================================

describe('下载中断后按原回执恢复，内容仍与回执同版', () => {
  it('中断时保留已下载段，恢复后补齐为同一版 3 段，不串新版', () => {
    // 请求 v1 交付
    const requested = requestDelivery()
    const receiptId = requested.data.receipt.receiptId
    const v1Hashes = [...requested.data.receipt.segmentHashes]
    const v1Version = requested.data.receipt.version

    // 只下载两段，然后中断
    downloadAllButOne(receiptId, requested.data.edition, 2)
    const interrupted = interruptDownload(receiptId)
    expect(interrupted.ok).toBe(true)
    expect(interrupted.data.downloadedHashes).toHaveLength(2)
    expect(interrupted.data.completed).toBe(false)

    // 期间线上路线换版
    const v2 = publishNextEdition('2026-12-11T00:00:00.000Z')
    expect(onlineLatestEdition().version).toBe(v2.version)
    expect(v2.version).not.toBe(v1Version)

    // 按原回执恢复
    const resumed = resumeDelivery(receiptId)
    expect(resumed.ok).toBe(true)
    const restored = resumed.data
    expect(restored.completed).toBe(true)
    // 版次与指纹恒为回执的旧版
    expect(restored.receipt.version).toBe(v1Version)
    expect(restored.edition.version).toBe(v1Version)
    expect(restored.receipt.segmentHashes).toEqual(v1Hashes)
    expect(restored.edition.manifestHash).toBe(requested.data.edition.manifestHash)
    expect(verifyPackageIntegrity(restored)).toBe(true)
    // 恢复提示里点明线上已更新但回执钉在旧版
    expect(resumed.message).toContain('线上已更新')
    expect(resumed.message).toContain(v1Version)
    // 恢复件里绝不能出现新版指纹
    for (const v2Segment of v2.segments) {
      expect(restored.edition.segments.map((s) => s.contentHash)).not.toContain(v2Segment.contentHash)
    }
  })

  it('未下载齐全时不能完成交付', () => {
    const requested = requestDelivery()
    const receiptId = requested.data.receipt.receiptId
    markSegmentDownloaded(receiptId, requested.data.edition.segments[0].contentHash)
    const done = completeDelivery(receiptId)
    expect(done.ok).toBe(false)
    expect(done.message).toContain('三段尚未下载齐全')
  })

  it('下载段与回执清单不符时拒绝写入，防止串版', () => {
    const requested = requestDelivery()
    const receiptId = requested.data.receipt.receiptId
    const v2 = publishNextEdition()
    const foreignHash = v2.segments[0].contentHash
    const rejected = markSegmentDownloaded(receiptId, foreignHash)
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('回执清单不符')
  })

  it('对不存在的回执恢复直接失败', () => {
    const r = resumeDelivery('DLV-9999')
    expect(r.ok).toBe(false)
    expect(r.message).toContain('找不到对应交付件')
  })

  it('重复恢复同一份回执结果幂等，仍是同一版', () => {
    const requested = requestDelivery()
    const receiptId = requested.data.receipt.receiptId
    requested.data.edition.segments.forEach((s) => markSegmentDownloaded(receiptId, s.contentHash))
    completeDelivery(receiptId)
    const again = resumeDelivery(receiptId)
    expect(again.ok).toBe(true)
    expect(again.data.receipt.version).toBe(requested.data.receipt.version)
  })
})

// ============================================================
// 4. 离线查阅：0 段 vs 同版 3 段
// ============================================================

describe('断网打开图册查剖面', () => {
  it('首次打开未请求交付：可查路线为 0 段', () => {
    expect(offlineSegmentCount()).toBe(0)
  })

  it('请求并完成交付后断网：可查同一版 3 段', () => {
    const requested = requestDelivery()
    const pkg = requested.data
    pkg.edition.segments.forEach((s) => {
      expect(markSegmentDownloaded(pkg.receipt.receiptId, s.contentHash).ok).toBe(true)
    })
    expect(completeDelivery(pkg.receipt.receiptId).ok).toBe(true)
    expect(offlineSegmentCount()).toBe(3)
    const offline = openOfflineProfile()
    expect(offline).not.toBeNull()
    expect(offline.receipt.version).toBe(pkg.receipt.version)
    expect(offline.edition.segments.map((s) => s.name)).toEqual(['北坡', '山脊', '东谷'])
  })

  it('线上换版后再断网，离线件仍是交付时的旧版 3 段', () => {
    const requested = requestDelivery()
    const pkg = requested.data
    pkg.edition.segments.forEach((s) => markSegmentDownloaded(pkg.receipt.receiptId, s.contentHash))
    completeDelivery(pkg.receipt.receiptId)
    const oldVersion = pkg.receipt.version
    publishNextEdition()
    const offline = openOfflineProfile()
    expect(offline.receipt.version).toBe(oldVersion)
    expect(offline.edition.version).toBe(oldVersion)
    expect(offlineSegmentCount()).toBe(3)
  })
})

// ============================================================
// 5. R-23A 旧确认 / R-23B 换版待办与办资格
// ============================================================

describe('R-23A 旧现场确认与 R-23B 换版材料', () => {
  function setupOldConfirmation() {
    const requested = requestDelivery()
    const pkg = requested.data
    pkg.edition.segments.forEach((s) => markSegmentDownloaded(pkg.receipt.receiptId, s.contentHash))
    completeDelivery(pkg.receipt.receiptId)
    const confirmation = recordFieldConfirmation({
      caseNo: 'R-23A',
      receiptId: pkg.receipt.receiptId,
      title: '山脊剖面现场确认',
    })
    expect(confirmation.ok).toBe(true)
    return { receiptId: pkg.receipt.receiptId, oldVersion: pkg.receipt.version, pkg }
  }

  it('R-23A 凭旧版回执确认后具备办资格，且锚定旧版', () => {
    const { oldVersion } = setupOldConfirmation()
    const eligibility = caseEligibility('R-23A')
    expect(eligibility.eligible).toBe(true)
    expect(eligibility.version).toBe(oldVersion)
  })

  it('线上换版后另开 R-23B：未领取未确认，无办资格', () => {
    const { oldVersion } = setupOldConfirmation()
    publishNextEdition()
    const opened = openVersionChangeCase({ caseNo: 'R-23B', sourceCaseNo: 'R-23A' })
    expect(opened.ok).toBe(true)
    expect(opened.data.status).toBe('待确认')
    expect(opened.data.targetVersion).not.toBe(oldVersion)
    expect(opened.data.receiptId).toBeUndefined()

    const eligibility = caseEligibility('R-23B')
    expect(eligibility.eligible).toBe(false)
    expect(eligibility.reason).toContain('尚未确认')
  })

  it('重新打开原交付仍恢复同一旧离线件，工作台可凭它核对 R-23A', () => {
    const { receiptId, oldVersion } = setupOldConfirmation()
    publishNextEdition()
    const reopened = verifyFieldMaterial('R-23A')
    expect(reopened.ok).toBe(true)
    expect(reopened.data.pkg.receipt.receiptId).toBe(receiptId)
    expect(reopened.data.pkg.receipt.version).toBe(oldVersion)
    expect(reopened.message).toContain('线上现为')
    // 旧件三段指纹完整
    expect(verifyPackageIntegrity(reopened.data.pkg)).toBe(true)
    expect(reopened.data.pkg.edition.segments).toHaveLength(3)
  })

  it('用旧版回执确认 R-23B 被拒：旧回执不能办理换版', () => {
    const { receiptId } = setupOldConfirmation()
    publishNextEdition()
    openVersionChangeCase({ caseNo: 'R-23B', sourceCaseNo: 'R-23A' })
    const rejected = confirmVersionChange('R-23B', receiptId)
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('版次')
    expect(caseEligibility('R-23B').eligible).toBe(false)
  })

  it('确认 R-23B 换版并取得新版回执后，R-23B 产生新办资格', () => {
    setupOldConfirmation()
    const v2 = publishNextEdition()
    openVersionChangeCase({ caseNo: 'R-23B', sourceCaseNo: 'R-23A' })

    // 请求并完成一份新版交付
    const newDelivery = requestDelivery()
    expect(newDelivery.data.receipt.version).toBe(v2.version)
    newDelivery.data.edition.segments.forEach((s) =>
      markSegmentDownloaded(newDelivery.data.receipt.receiptId, s.contentHash),
    )
    completeDelivery(newDelivery.data.receipt.receiptId)

    const confirmed = confirmVersionChange('R-23B', newDelivery.data.receipt.receiptId)
    expect(confirmed.ok).toBe(true)
    const eligibility = caseEligibility('R-23B')
    expect(eligibility.eligible).toBe(true)
    expect(eligibility.receiptId).toBe(newDelivery.data.receipt.receiptId)
    expect(eligibility.version).toBe(v2.version)
  })

  it('R-23B 确认后，R-23A 的旧现场确认仍继续使用原回执、仍有办资格', () => {
    const { receiptId, oldVersion } = setupOldConfirmation()
    publishNextEdition()
    openVersionChangeCase({ caseNo: 'R-23B', sourceCaseNo: 'R-23A' })
    const newDelivery = requestDelivery()
    newDelivery.data.edition.segments.forEach((s) =>
      markSegmentDownloaded(newDelivery.data.receipt.receiptId, s.contentHash),
    )
    completeDelivery(newDelivery.data.receipt.receiptId)
    confirmVersionChange('R-23B', newDelivery.data.receipt.receiptId)

    const aEligibility = caseEligibility('R-23A')
    expect(aEligibility.eligible).toBe(true)
    expect(aEligibility.receiptId).toBe(receiptId)
    expect(aEligibility.version).toBe(oldVersion)

    const reopenedA = verifyFieldMaterial('R-23A')
    expect(reopenedA.data.pkg.receipt.version).toBe(oldVersion)
    const reopenedB = verifyFieldMaterial('R-23B')
    expect(reopenedB.data.pkg.receipt.version).not.toBe(oldVersion)
  })

  it('未换版时不能另开换版材料', () => {
    setupOldConfirmation()
    const opened = openVersionChangeCase({ caseNo: 'R-23B', sourceCaseNo: 'R-23A' })
    expect(opened.ok).toBe(false)
    expect(opened.message).toContain('尚未换版')
  })

  it('未完成交付的回执不能作为现场确认依据', () => {
    const requested = requestDelivery()
    const r = recordFieldConfirmation({ caseNo: 'R-23A', receiptId: requested.data.receipt.receiptId })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('尚未完成')
  })
})

// ============================================================
// 6. 旧离线件长期可辨认 + 中断恢复不接新版
// ============================================================

describe('旧离线件辨认与新旧隔离', () => {
  it('凭旧段指纹能辨认出旧交付件，新交付件不含旧指纹', () => {
    const old = requestDelivery()
    old.data.edition.segments.forEach((s) => markSegmentDownloaded(old.data.receipt.receiptId, s.contentHash))
    completeDelivery(old.data.receipt.receiptId)
    const oldRidgeHash = old.data.edition.segments.find((s) => s.key === 'ridge').contentHash

    publishNextEdition()
    const fresh = requestDelivery()
    fresh.data.edition.segments.forEach((s) => markSegmentDownloaded(fresh.data.receipt.receiptId, s.contentHash))
    completeDelivery(fresh.data.receipt.receiptId)

    // 旧指纹仍能定位到旧件
    const identified = identifyOfflinePackage(oldRidgeHash)
    expect(identified).not.toBeNull()
    expect(identified.receipt.receiptId).toBe(old.data.receipt.receiptId)
    // 新件里查不到旧山脊指纹
    const newHashes = fresh.data.edition.segments.map((s) => s.contentHash)
    expect(newHashes).not.toContain(oldRidgeHash)
  })

  it('下载中断后线上换版，按原回执恢复仍核对同一交付件，旧记录不接新版', () => {
    const requested = requestDelivery()
    const receiptId = requested.data.receipt.receiptId
    const oldHashes = requested.data.edition.segments.map((s) => s.contentHash)
    // 下载一段即中断
    markSegmentDownloaded(receiptId, requested.data.edition.segments[0].contentHash)
    interruptDownload(receiptId)
    const v2 = publishNextEdition()

    const resumed = resumeDelivery(receiptId)
    expect(resumed.ok).toBe(true)
    const restoredHashes = resumed.data.edition.segments.map((s) => s.contentHash)
    expect(restoredHashes).toEqual(oldHashes)
    for (const v2Segment of v2.segments) {
      expect(restoredHashes).not.toContain(v2Segment.contentHash)
    }
    // 这份恢复件仍可支撑基于旧版的现场核对
    expect(offlineSegmentCount()).toBe(3)
  })

  it('多份交付件并存：列表保留全部回执，默认离线件为最近完成的一份', () => {
    const first = requestDelivery()
    first.data.edition.segments.forEach((s) => markSegmentDownloaded(first.data.receipt.receiptId, s.contentHash))
    completeDelivery(first.data.receipt.receiptId)
    publishNextEdition()
    const second = requestDelivery()
    second.data.edition.segments.forEach((s) => markSegmentDownloaded(second.data.receipt.receiptId, s.contentHash))
    completeDelivery(second.data.receipt.receiptId)

    expect(listPackages()).toHaveLength(2)
    expect(openOfflineProfile().receipt.receiptId).toBe(second.data.receipt.receiptId)
    // 旧件仍在且完整可辨认
    const oldPkg = listPackages().find((p) => p.receipt.receiptId === first.data.receipt.receiptId)
    expect(oldPkg.completed).toBe(true)
    expect(verifyPackageIntegrity(oldPkg)).toBe(true)
  })
})
