# 光缆巡检记录

登记光缆区段与杆塔信息，管理光时域测试与故障定位，生成巡线报告与统计。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── desk.html|desk.js     现场路线图册入口（选段/在线查阅/离线交付/断网查阅）
│   ├── profile.js            沿线剖面渲染器（在线与离线共用，取数与渲染分离）
│   ├── public/sw.js          图册离线外壳 Service Worker（只缓存外壳，不缓存剖面）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/views/AtlasDeliveryView.vue 图册离线交付工作台（回执/恢复/R-23A·B 验收）
│   ├── src/atlas/            图册离线交付领域：目录版次、指纹、交付回执、办资格
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── e2e/                      无头 Chromium + CDP 端到端验证脚本
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 光缆区段 | `segment` | 光缆区段 | 区段编号、起点位置、终点位置 |
| 杆塔记录 | `pole` | 杆塔记录 | 杆塔编号、杆塔类型、经纬坐标 |
| 光时域测试 | `ot` | 光时域测试 | 区段编号、测试波长、衰减值 |
| 接头记录 | `splice` | 接头记录 | 接头编号、接头位置、熔接损耗 |
| 路径变更 | `route` | 路径变更 | 原路径、新路径、变更原因 |
| 故障定位 | `fault` | 故障定位 | 区段编号、断点距离、发现时间 |
| 抢修记录 | `recover` | 抢修记录 | 故障编号、抢修方案、恢复时间 |
| 余量记录 | `margin` | 余量记录 | 区段编号、备缆长度、盘留位置 |
| 仪器台账 | `device` | 仪器台账 | 仪器编号、仪器型号、校准日期 |
| 现场照片 | `photo` | 现场照片 | 照片编号、拍摄对象、杆塔编号 |
| 鸟害记录 | `colony` | 鸟害记录 | 区段编号、鸟粪等级、防护措施 |
| 标识标记 | `posted` | 标识标记 | 标桩编号、标桩类型、位置描述 |
| 巡线合同 | `contract` | 巡线合同 | 合同文档号、巡线范围、服务商名 |
| 巡线安排 | `plan` | 巡线安排 | 区段编号、计划日期、巡线人员 |
| 巡线报告 | `report` | 巡线报告 | 巡线日期、区段编号、发现问题 |
| 资料归档 | `archive` | 资料归档 | 档案编号、归档日期、档案类型 |
| 统计数据 | `stats` | 统计数据 | 统计月份、巡线里程、故障次数 |
| 巡线交接 | `handover` | 巡线交接 | 交出人员、接手人员、交接区段 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `fiber-patrol-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 现场路线图册离线交付

现场图册入口是 `frontend/desk.html`（生产构建后为 `dist/desk.html`），工作台侧边导航
「图册离线交付」（路由 `/atlas-delivery`）管理回执与换版材料。领域逻辑独立放在
`frontend/src/atlas/`，与业务模块的 localStorage 数据分键（`fiber-patrol-desk:atlas-offline`）。

核心设计——**版次钉死 + 内容指纹 + 回执恢复**：

- 每条路线的三段剖面（北坡 / 山脊 / 东谷）按版次冻结，每段有确定性内容指纹（FNV-1a，
  见 `hash.ts`），整版有清单指纹；换版后即使只改山脊里程，三段与整单指纹都会变化。
- 巡线员选段后「请求离线交付」会冻结线上当前版并开出回执（`delivery-service.ts` 的
  `requestDelivery`），回执只记版次与指纹。逐段下载可中断；`resumeDelivery` 按原回执
  恢复，剩余段只从交付件自身的冻结副本补齐，绝不回线上拉新版，恢复后逐指纹校验同版。
- 断网查阅只认已完成交付件：未请求交付时可查 0 段；完成交付后断网可查回执钉住的同版
  3 段。`public/sw.js` 只缓存应用外壳（HTML/JS/CSS），业务剖面不进 SW 缓存，离线答案
  完全由回执决定，避免缓存把新版路线偷换成离线内容。
- R-23A/R-23B 换版：`recordFieldConfirmation` 登记 R-23A 旧现场确认并锚定旧回执；
  `openVersionChangeCase` 另开 R-23B（待确认，无办资格）；`confirmVersionChange` 必须
  出示与目标版次一致的新回执，旧回执因版次不符被拒。`caseEligibility` 是办资格验收口径，
  R-23A 旧确认始终沿用原回执，不会被接到新版路线。

测试与验证：

- 领域与视图单测：`cd frontend && npm test`（`tests/atlas-offline.test.ts` 26 项、
  `tests/atlas-view.test.ts` 4 项，原跨模块 55 项不变）。
- 无头浏览器端到端：先 `npm run build` 并 `npx vite preview`，再启动带
  `--remote-debugging-port` 的 Chromium，运行 `../e2e/cdp-client.mjs`（全流程 24 项）与
  `../e2e/offline-reload.mjs`（真实断网重载 7 项）。
- 重置图册档案：清掉 `fiber-patrol-desk:atlas-offline`，或在工作台视图点「重置图册档案」
  （等价于 `resetAtlasService()`）。
