// @ts-nocheck
// @vitest-environment jsdom
/**
 * 工作台「图册离线交付」视图组件测试（jsdom）。
 *
 * 验证验收口径在真实组件渲染与点击流上成立：
 * - 未请求交付时离线可查 0 段；请求并完成后变 3 段
 * - 线上换版后另开 R-23B：未确认无办资格，确认后有办资格
 * - R-23A 旧确认始终绑定旧回执，新旧办资格互不串扰
 */

import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it } from 'vitest'

import AtlasDeliveryView from '@/views/AtlasDeliveryView.vue'
import { resetAtlasService } from '@/atlas'

function text(wrapper, testid) {
  return wrapper.get(`[data-testid="${testid}"]`).text()
}

function click(wrapper, testid) {
  return wrapper.get(`[data-testid="${testid}"]`).trigger('click')
}

describe('工作台图册离线交付视图', () => {
  beforeEach(() => {
    resetAtlasService()
  })

  it('初始只列 v1 版次，离线可查 0 段，无回执无材料', async () => {
    const wrapper = mount(AtlasDeliveryView)
    await flushPromises()
    expect(text(wrapper, 'online-version')).toBe('1.0.0')
    expect(text(wrapper, 'wb-offline-count')).toBe('0')
    expect(wrapper.findAll('[data-testid^="pkg-row-"]')).toHaveLength(0)
    expect(wrapper.findAll('[data-testid^="case-row-"]')).toHaveLength(0)
  })

  it('请求离线交付后出现回执，离线可查变为 3 段', async () => {
    const wrapper = mount(AtlasDeliveryView)
    await flushPromises()
    await click(wrapper, 'wb-request-delivery')
    await flushPromises()
    expect(text(wrapper, 'wb-offline-count')).toBe('3')
    const pkgRow = wrapper.get('[data-testid^="pkg-row-"]')
    expect(pkgRow.text()).toContain('1.0.0')
    expect(pkgRow.text()).toContain('已完成')
  })

  it('完整 R-23A/R-23B 验收流：未确认无资格，确认后产生新资格且旧确认不受影响', async () => {
    const wrapper = mount(AtlasDeliveryView)
    await flushPromises()

    // 1) 请求第一份交付并登记 R-23A 旧确认
    await click(wrapper, 'wb-request-delivery')
    await flushPromises()
    await click(wrapper, 'open-r23a')
    await flushPromises()
    expect(text(wrapper, 'case-status-R-23A')).toBe('已确认')
    expect(text(wrapper, 'eligibility-R-23A')).toContain('有办资格')

    // 2) 线上换版，另开 R-23B（未确认 → 无办资格）
    await click(wrapper, 'publish-next-edition')
    await flushPromises()
    expect(text(wrapper, 'online-version')).toBe('1.0.1')
    await click(wrapper, 'open-r23b')
    await flushPromises()
    expect(text(wrapper, 'case-status-R-23B')).toBe('待确认')
    expect(text(wrapper, 'eligibility-R-23B')).toContain('无办资格')

    // 3) 没有新版回执时点确认应被拒，仍无资格
    await click(wrapper, 'confirm-r23b')
    await flushPromises()
    expect(text(wrapper, 'case-status-R-23B')).toBe('待确认')

    // 4) 请求新版交付（自动完成）后确认 R-23B
    await click(wrapper, 'wb-request-delivery')
    await flushPromises()
    await click(wrapper, 'confirm-r23b')
    await flushPromises()
    expect(text(wrapper, 'case-status-R-23B')).toBe('已确认')
    expect(text(wrapper, 'eligibility-R-23B')).toContain('有办资格')

    // 5) R-23A 仍是旧版有资格，两笔材料锚定不同回执
    expect(text(wrapper, 'eligibility-R-23A')).toContain('有办资格')
    const rowA = wrapper.get('[data-testid="case-row-R-23A"]').text()
    const rowB = wrapper.get('[data-testid="case-row-R-23B"]').text()
    expect(rowA).toContain('1.0.0')
    expect(rowB).toContain('1.0.1')
    const receiptA = rowA.match(/DLV-\d{4}/)[0]
    const receiptB = rowB.match(/DLV-\d{4}/)[0]
    expect(receiptA).not.toBe(receiptB)
  })

  it('打开 R-23A 锚定离线件核对，展示旧版三段指纹', async () => {
    const wrapper = mount(AtlasDeliveryView)
    await flushPromises()
    await click(wrapper, 'wb-request-delivery')
    await flushPromises()
    await click(wrapper, 'open-r23a')
    await flushPromises()
    await click(wrapper, 'publish-next-edition')
    await flushPromises()
    await click(wrapper, 'verify-case-R-23A')
    await flushPromises()
    const segments = wrapper.findAll('[data-testid^="verify-segment-"]')
    expect(segments).toHaveLength(3)
    // 核对结果中的版次仍是旧版 1.0.0，而非线上 1.0.1
    for (const row of segments) {
      expect(row.text()).toContain('1.0.0')
      expect(row.text()).not.toContain('1.0.1')
    }
  })
})
