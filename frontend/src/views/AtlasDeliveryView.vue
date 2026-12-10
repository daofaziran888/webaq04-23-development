<template>
  <section class="page atlas-workbench">
    <header class="page-head">
      <div>
        <h2>图册离线交付</h2>
        <p class="page-desc">
          管理北岭步道沿线剖面的离线交付回执、下载恢复与换版材料；离线件按回执指纹钉版，旧现场确认不会接到新版路线。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="publish-next-edition" @click="publishNewEdition">
          模拟线上换版
        </button>
        <button class="btn ghost" type="button" data-testid="reset-atlas" @click="resetAll">重置图册档案</button>
      </div>
    </header>

    <p class="status-legend">
      <span class="legend-item">线上当前版次：<strong data-testid="online-version">{{ onlineVersion }}</strong></span>
      <span class="legend-item">离线可查段数：<strong data-testid="wb-offline-count">{{ offlineCount }}</strong> 段</span>
      <span class="legend-item">交付回执：{{ packages.length }} 份</span>
      <span class="legend-item">在办材料：{{ cases.length }} 笔</span>
    </p>

    <p v-if="message" class="desk-message" :class="{ 'error-text': messageError }" role="status" data-testid="wb-message">
      {{ message }}
    </p>

    <details open class="flow-section">
      <summary>线上路线版次（目录）</summary>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>版次</th><th>发布时间</th><th>整单指纹</th><th>段数</th><th>山脊剖面（米）</th></tr>
          </thead>
          <tbody>
            <tr v-for="edition in editions" :key="edition.version" :data-testid="`edition-row-${edition.version}`">
              <td>{{ edition.version }}</td>
              <td>{{ edition.issuedAt }}</td>
              <td><code>{{ edition.manifestHash }}</code></td>
              <td>{{ edition.segments.length }}</td>
              <td>{{ ridgeText(edition) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <details open class="flow-section">
      <summary>离线交付回执与下载恢复</summary>
      <div class="page-actions inner-actions">
        <button class="btn primary" type="button" data-testid="wb-request-delivery" @click="requestNew">
          按线上当前版请求离线交付
        </button>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>回执编号</th><th>钉住版次</th><th>整单指纹</th><th>下载进度</th><th>状态</th><th>核对动作</th></tr>
          </thead>
          <tbody>
            <tr v-for="pkg in packages" :key="pkg.receipt.receiptId" :data-testid="`pkg-row-${pkg.receipt.receiptId}`">
              <td>{{ pkg.receipt.receiptId }}</td>
              <td>{{ pkg.receipt.version }}</td>
              <td><code>{{ pkg.receipt.manifestHash }}</code></td>
              <td>{{ pkg.downloadedHashes.length }}/{{ pkg.receipt.segmentCount }}</td>
              <td :data-testid="`pkg-status-${pkg.receipt.receiptId}`">{{ pkg.completed ? '已完成' : '中断/未完成' }}</td>
              <td class="row-actions">
                <button class="link" type="button" :data-testid="`wb-resume-${pkg.receipt.receiptId}`" @click="resume(pkg.receipt.receiptId)">
                  按回执恢复
                </button>
                <button class="link" type="button" :data-testid="`wb-verify-${pkg.receipt.receiptId}`" @click="verifyPackage(pkg.receipt.receiptId)">
                  指纹核对
                </button>
              </td>
            </tr>
            <tr v-if="!packages.length">
              <td colspan="6" class="empty-state">尚无离线交付回执，可在现场图册或此处请求交付</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <details open class="flow-section">
      <summary>在办材料与办资格验收（R-23A 旧确认 / R-23B 换版）</summary>
      <div class="page-actions inner-actions">
        <button class="btn" type="button" data-testid="open-r23a" @click="openR23A">登记 R-23A 旧现场确认</button>
        <button class="btn" type="button" data-testid="open-r23b" @click="openR23B">另开 R-23B 换版材料</button>
        <button class="btn primary" type="button" data-testid="confirm-r23b" @click="confirmR23B">确认 R-23B 换版</button>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>材料编号</th><th>状态</th><th>目标/锚定版次</th><th>绑定回执</th><th>办资格</th><th>核对动作</th></tr>
          </thead>
          <tbody>
            <tr v-for="item in cases" :key="item.caseNo" :data-testid="`case-row-${item.caseNo}`">
              <td>{{ item.caseNo }}</td>
              <td :data-testid="`case-status-${item.caseNo}`">{{ item.status }}</td>
              <td>{{ item.anchoredVersion || item.targetVersion || '—' }}</td>
              <td>{{ item.receiptId || '未绑定' }}</td>
              <td :data-testid="`eligibility-${item.caseNo}`" :class="eligibilityOf(item.caseNo).eligible ? 'ok-text' : 'error-text'">
                {{ eligibilityOf(item.caseNo).eligible ? '有办资格' : '无办资格' }}
              </td>
              <td class="row-actions">
                <button class="link" type="button" :data-testid="`verify-case-${item.caseNo}`" @click="verifyCase(item.caseNo)">
                  打开锚定离线件核对
                </button>
              </td>
            </tr>
            <tr v-if="!cases.length">
              <td colspan="6" class="empty-state">尚无在办材料</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <details v-if="verifiedPackage" open class="flow-section">
      <summary>离线件核对结果 · {{ verifiedPackage.receipt.receiptId }}</summary>
      <p class="page-desc">{{ verifyNote }}</p>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr><th>剖面段</th><th>里程（米）</th><th>版次</th><th>内容指纹</th></tr>
          </thead>
          <tbody>
            <tr v-for="segment in verifiedPackage.edition.segments" :key="segment.contentHash" :data-testid="`verify-segment-${segment.key}`">
              <td>{{ segment.name }}</td>
              <td>{{ segment.startMeter }} 至 {{ segment.finishMeter }}</td>
              <td>{{ segment.routeVersion }}</td>
              <td><code>{{ segment.contentHash }}</code></td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>

    <footer class="page-foot">
      <span>交付件与回执保存在本机浏览器（fiber-patrol-desk:atlas-offline），断网重开仍可核对</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import {
  caseEligibility,
  completeDelivery,
  confirmVersionChange,
  listCases,
  listPackages,
  markSegmentDownloaded,
  offlineSegmentCount,
  onlineEditions,
  openOfflineProfile,
  openVersionChangeCase,
  publishNextEdition,
  recordFieldConfirmation,
  requestDelivery,
  resetAtlasService,
  resumeDelivery,
  verifyFieldMaterial,
  verifyPackageIntegrity,
} from '@/atlas'
import type { FieldCase, OfflinePackage, RouteEdition } from '@/atlas'

const editions = ref<RouteEdition[]>([])
const packages = ref<OfflinePackage[]>([])
const cases = ref<FieldCase[]>([])
const message = ref('')
const messageError = ref(false)
const verifiedPackage = ref<OfflinePackage | null>(null)
const verifyNote = ref('')

const onlineVersion = ref('—')
const offlineCount = ref(0)

function ridgeText(edition: RouteEdition): string {
  const ridge = edition.segments.find((segment) => segment.key === 'ridge')
  return ridge ? `${ridge.startMeter} 至 ${ridge.finishMeter}` : '—'
}

function notify(text: string, isError = false): void {
  message.value = text
  messageError.value = isError
}

function refresh(): void {
  editions.value = onlineEditions()
  packages.value = listPackages()
  cases.value = listCases()
  // atlas 存储在 Vue 响应式系统之外，版次与离线段数在每次刷新时显式同步。
  onlineVersion.value = editions.value[editions.value.length - 1]?.version ?? '—'
  offlineCount.value = offlineSegmentCount()
}

function finishPackage(receiptId: string): void {
  const pkg = listPackages().find((item) => item.receipt.receiptId === receiptId)
  if (!pkg) return
  for (const segment of pkg.edition.segments) {
    if (!pkg.downloadedHashes.includes(segment.contentHash)) {
      markSegmentDownloaded(receiptId, segment.contentHash)
    }
  }
  // 三段补齐后显式完成交付，回执才真正具备离线查阅与办资格效力。
  completeDelivery(receiptId)
}

function publishNewEdition(): void {
  const next = publishNextEdition()
  refresh()
  notify(`线上路线已换版到 ${next.version}；既有离线回执不受影响，仍钉在各自版次。`)
}

function requestNew(): void {
  const result = requestDelivery()
  if (!result.ok || !result.data) {
    notify(result.message, true)
    return
  }
  // 工作台请求即一次性补齐三段并完成，模拟取得完整交付件。
  finishPackage(result.data.receipt.receiptId)
  refresh()
  notify(`已取得回执 ${result.data.receipt.receiptId}，钉住版次 ${result.data.receipt.version}，三段可离线核对。`)
}

function resume(receiptId: string): void {
  const result = resumeDelivery(receiptId)
  refresh()
  notify(result.message, !result.ok)
}

function verifyPackage(receiptId: string): void {
  const pkg = listPackages().find((item) => item.receipt.receiptId === receiptId)
  if (!pkg) {
    notify('找不到对应离线交付件', true)
    return
  }
  const intact = verifyPackageIntegrity(pkg)
  verifiedPackage.value = pkg
  verifyNote.value = intact
    ? `回执 ${receiptId} 指纹校验通过，${pkg.receipt.segmentCount} 段内容与回执同属版次 ${pkg.receipt.version}。`
    : '指纹校验失败，离线件与回执不属于同一版，禁止核对。'
  notify(verifyNote.value, !intact)
}

function eligibilityOf(caseNo: string) {
  return caseEligibility(caseNo)
}

function latestCompletedReceipt(version: string): string | undefined {
  return [...listPackages()]
    .reverse()
    .find((item) => item.completed && item.receipt.version === version)?.receipt.receiptId
}

function openR23A(): void {
  const offline = openOfflineProfile()
  if (!offline) {
    notify('还没有完成的离线交付件，无法登记 R-23A 现场确认。', true)
    return
  }
  const result = recordFieldConfirmation({
    caseNo: 'R-23A',
    receiptId: offline.receipt.receiptId,
    title: '山脊剖面现场确认',
  })
  refresh()
  notify(result.message, !result.ok)
}

function openR23B(): void {
  const result = openVersionChangeCase({ caseNo: 'R-23B', sourceCaseNo: 'R-23A' })
  refresh()
  notify(result.message, !result.ok)
}

function confirmR23B(): void {
  const target = listCases().find((item) => item.caseNo === 'R-23B')
  if (!target) {
    notify('R-23B 尚未开立，请先另开换版材料。', true)
    return
  }
  if (target.status === '已确认') {
    notify('R-23B 已确认换版，无需重复确认。')
    return
  }
  const receiptId = latestCompletedReceipt(target.targetVersion ?? '')
  if (!receiptId) {
    notify(`没有版次 ${target.targetVersion} 的新版交付回执，请先请求并完成新版离线交付。`, true)
    return
  }
  const result = confirmVersionChange('R-23B', receiptId)
  refresh()
  notify(result.message, !result.ok)
}

function verifyCase(caseNo: string): void {
  const result = verifyFieldMaterial(caseNo)
  if (!result.ok || !result.data) {
    notify(result.message, true)
    return
  }
  verifiedPackage.value = result.data.pkg
  verifyNote.value = result.message
  notify(result.message)
}

function resetAll(): void {
  resetAtlasService()
  verifiedPackage.value = null
  verifyNote.value = ''
  refresh()
  notify('已重置图册离线交付档案，回到仅含 v1 线上版次的初始状态。')
}

onMounted(refresh)
</script>

<style scoped>
.atlas-workbench .inner-actions {
  margin: 10px 0;
}
.atlas-workbench code {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 12px;
  background: #eef2f7;
  padding: 1px 6px;
  border-radius: 4px;
}
.ok-text {
  color: #176f4c;
  font-weight: 700;
}
.desk-message {
  background: #eef6f0;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 13px;
}
.desk-message.error-text {
  background: #fdeceb;
}
.flow-section {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  margin-bottom: 14px;
}
.flow-section summary {
  padding: 12px 16px;
  cursor: pointer;
  font-weight: 600;
  font-size: 14px;
  background: #e6ede7;
  border-radius: 8px 8px 0 0;
}
.flow-section .table-scroll {
  border: 0;
  border-radius: 0;
}
</style>
