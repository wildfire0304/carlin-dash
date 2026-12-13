# Carlin-Dash

> 面向自己与受邀好友（5–50 人小圈子）的高品味美股行情与投研终端 —— 离线预计算、100ms 级秒开、MongoDB 驱动、全链路强类型可控。

## 项目定位

`carlin-dash` 是一个**邀请制小圈子美股市场数据与情绪监控平台**。它在设计上吸取了 PanicDash 等中文美股看板的核心精华（中文散户语境、红涨绿跌、多时区、四因子情绪、板块轮动、内部人与筹码监控、风控工具箱），同时在架构与代码品味上做了彻底重构：

- **离线预计算 + 读库秒开**：后台定时采集与预计算落盘 MongoDB，多人并发刷新首页对上游 API 请求数为 **0**，彻底告别「加载中…」卡顿。
- **MongoDB 原生时序 + 异构文档**：使用 MongoDB Time Series 集合存储日线与盘中轨迹（自带 TTL 过期），文档模型天然契合财报卡片、Form 4、13F 与用户偏好。
- **邀请制多用户隔离**：全站共享市场数据（1 份计算 N 人复用）+ 按 `user_id` 强隔离的私有自选、偏好、复盘笔记与独立告警通道（各自飞书/Telegram）。
- **高技术品味工程底座**：后端 Clean/Hexagonal 分层（`domain/` 纯函数量化引擎 100% 可单测）+ `openapi-typescript` 端到端强类型契约 + 纯 SPA 零水合闪烁 + 金融级 `tabular-nums` 排版。

## 核心文档导航

| 文档 | 内容说明 |
| :--- | :--- |
| [01-project-proposal.md](./docs/01-project-proposal.md) | **项目策划案**：产品定位、对标分析与取舍、邀请制角色模型、7 大工作区范围、Phase 1–3 路线图与合规红线 |
| [02-business-architecture.md](./docs/02-business-architecture.md) | **业务架构与指标口径**：共享域与用户私有域分层、动态股票池并集与配额护栏、量化公式（四因子情绪/轮动热度/Form 4 异动/背离口径）、合规数据源策略 |
| [03-technical-architecture.md](./docs/03-technical-architecture.md) | **技术架构与高品味工程设计**：MongoDB 集合与 Time Series/TTL/索引设计、六边形分层架构、端到端强类型契约、Feature-Sliced 前端结构、API 契约与 Docker 部署方案 |
| [04-ui-design-system.md](./docs/04-ui-design-system.md) | **UI 设计规范与双端适配架构**：Dark-First Design Tokens、字体与 `tabular-nums` 规范、图表/组件选型、Desktop + Mobile 响应式布局/表格降维/触控优化与 PWA 体验 |
| [05-implementation-roadmap.md](./docs/05-implementation-roadmap.md) | **工程实施任务拆解与 TODO 清单**：按 Phase 0–3 拆解的编号级工程任务、前后端归属与验收标准 |

## 实施路线速览

- **Phase 1 — 核心看盘 MVP（已完成 5 个切片）**：Clean Architecture 后端 + MongoDB 7 + 582 只美股数据底座 + `市场总览 / 板块与热力图（AI 产业链 8×43 & 12 核心主题 533 股）/ 我的自选 / 点位与选股（单表扫全池：点位 + 偏离 + 四步技术指标 + 战术预设）/ 个股详情（`/stock/:symbol` Tab 1 盘面与概况：日线 K 线 + 四步体检 + 交易计划 + 估值三栏 + Peers）`；待补「Tab 2 财报与三表 / Tab 3 筹码」与后置的「邀请制认证」。
- **Phase 2 — 筹码、事件与全池覆盖**：标普 500 + 纳指 100 热力图与筛选器、财报日历（含 `.ics`）、FRED 10 项宏观、SEC Form 4 内部人异动、做空与 13F 定时快照归档。
- **Phase 3 — 深度投研与个性化推送**：个股深度档案 `/stock/:symbol`、AI 去噪快讯流、以及成员各自的异动告警推送（飞书 / Telegram / 邮件）。
