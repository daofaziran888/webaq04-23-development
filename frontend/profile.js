/**
 * 沿线剖面渲染器。
 *
 * 在线查阅与离线查阅共用同一个渲染函数，区别只在传入的数据来源：
 * - 在线：线上目录当前版次；
 * - 离线：已完成交付回执钉住的冻结版次。
 * 渲染层不做任何取数，保证断网时不会回源串到新版。
 */
export function renderProfile(container, options = {}) {
  const {
    title = '沿线剖面',
    edition = null,
    highlightKey = null,
    offline = false,
    emptyText = '暂无可展示的剖面',
  } = options

  if (!edition || !edition.segments || !edition.segments.length) {
    container.replaceChildren()
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = emptyText
    container.append(empty)
    container.hidden = false
    return
  }

  const head = document.createElement('div')
  head.className = 'profile-head'
  const heading = document.createElement('h3')
  heading.textContent = title
  const tag = document.createElement('span')
  tag.className = offline ? 'version-tag offline' : 'version-tag online'
  tag.textContent = `${offline ? '离线件' : '线上版'} · ${edition.routeName} · 版次 ${edition.version}`
  head.append(heading, tag)

  const list = document.createElement('ol')
  list.className = 'profile-list'
  for (const segment of edition.segments) {
    const row = document.createElement('li')
    row.className = 'profile-row'
    if (segment.key === highlightKey) row.classList.add('selected')
    row.dataset.testid = `profile-segment-${segment.key}`
    row.dataset.hash = segment.contentHash
    row.dataset.version = segment.routeVersion

    const name = document.createElement('strong')
    name.textContent = segment.name
    const meters = document.createElement('span')
    meters.textContent = `${segment.startMeter} 至 ${segment.finishMeter} 米`
    const hash = document.createElement('code')
    hash.className = 'segment-hash'
    hash.textContent = `指纹 ${segment.contentHash}`
    row.append(name, meters, hash)
    list.append(row)
  }

  const foot = document.createElement('p')
  foot.className = 'profile-foot'
  foot.textContent = `整单指纹 ${edition.manifestHash} · 共 ${edition.segments.length} 段`

  container.replaceChildren(head, list, foot)
  container.hidden = false
}
