# Carlin-Dash 工程实施任务拆解与 TODO 清单

> 本清单严格按照「**先底座、再数据管道、后业务页面、逐阶段可交付**」的原则拆解。  
> 每一项均带明确的任务编号、归属层级与可验证的完成标准（DoD）。

---

## Phase 0：工程骨架与质量门禁（当前阶段）

- [x] **P0-01** 初始化 Git 仓库与 4 份核心架构文档（策划案、业务架构、技术架构、双端 UI 规范）
- [x] **P0-02** 搭建后端 Clean Architecture 骨架（`domain` / `ports` / `adapters` / `application` / `interfaces` / `core`）
- [x] **P0-03** 封装 MongoDB `AsyncMongoClient` 生命周期、Time Series 集合（`daily_bars` / `quote_ticks`）与全量幂等索引
- [x] **P0-04** 实现基础工程中间件：`RequestIdMiddleware`、`structlog` 结构化日志、`Singleflight` 请求合并、`/api/v1/health`
- [x] **P0-05** 搭建前端 React 19 + Vite + TS + Tailwind v4 骨架、Dark/Light + 红绿配色 Design Tokens、双端响应式 `AppShell`（桌面折叠侧栏 + 移动底部 5 Tab）与 `openapi-fetch` 客户端
- [x] **P0-06** 配齐 `docker-compose.yml`、`Dockerfile`、`Caddyfile`、`.env.example` 与 `Makefile`
- [x] **P0-07** 本地执行 `make setup` 与 `make check`，验证 `ruff`、`mypy --strict`、`pytest`、`biome`、`tsc` 全绿通过
- [ ] **P0-08** 本地启动 MongoDB 7 实例，验证 `/api/v1/health` 返回 `mongo_connected: true` 且全部索引创建成功

---

## Phase 1：邀请制底座 + 极速看盘 MVP

### 1.1 邀请制认证与小圈子治理（Backend + Frontend）
- [ ] **P1-01** `[Backend]` 实现 `users` / `invite_codes` / `user_preferences` MongoDB Repository
- [ ] **P1-02** `[Backend]` 实现 Argon2id 密码哈希、HttpOnly Cookie JWT 会话与 RBAC 依赖（`get_current_user` / `require_admin`）
- [ ] **P1-03** `[Backend]` 暴露 `/api/v1/auth/{register,login,logout,me}`、`/api/v1/me/preferences`、`/api/v1/admin/invites` 接口
- [ ] **P1-04** `[Backend]` 编写 CLI 初始化脚本（`create-admin` 创建首个站长账号与初始邀请码）
- [ ] **P1-05** `[Frontend]` 实现极简登录/邀请码注册页、路由守卫与偏好设置静默同步
- [ ] **P1-06** `[Frontend]` 实现 `/admin` 页面（邀请码发放/吊销 + 定时任务 `job_runs` 健康状态与一键手动触发）

### 1.2 核心股票池与上游数据适配器（Backend）
- [ ] **P1-07** `[Data]` 维护初始种子配置 `data/seed_sectors.json`（7 大科技赛道 38–50 只核心股 + 大盘/期货/商品/加密基准）
- [ ] **P1-08** `[Backend]` 实现 `YahooMarketProvider`（带限流、重试、批量拉取报价与历史日线，实现 `MarketDataPort`）
- [ ] **P1-09** `[Backend]` 实现 `FredMacroProvider`（拉取 `BAMLH0A0HYM2` 高收益债利差等 10 项宏观序列）与 `CnnSentimentProvider`
- [ ] **P1-10** `[Backend]` 实现 `job_runs` 审计装饰器 + 定时任务：`sync_tier1_quotes`（动态合并活跃用户自选并集，每 2 分钟）与 `sync_daily_close`（收盘后日线入库 + 宽表预计算）

### 1.3 纯函数量化领域引擎与单测（Backend `domain/`）
- [ ] **P1-11** `[Domain]` 实现 `sentiment.py`：自算四因子情绪指数（VIX 1Y 分位 + SPX vs MA200 + 宽度 + 高收益债利差，含缺项权重归一化降级）+ 100% 单测
- [ ] **P1-12** `[Domain]` 实现 `rotation.py`：板块回撤均值/中位数 + 资金轮动热度分（相对强弱 50% + 量能比 25% + MA50 宽度变化 25%）+ 100% 单测
- [ ] **P1-13** `[Domain]` 实现 `risk.py`：回撤修复矩阵、仓位与 1 年历史最大回撤/最差 21 日压测、VIX 5 年分位与年化波动率 + 100% 单测

### 1.4 MVP 四大高频业务页面（双端适配）
- [ ] **P1-14** `[Shared UI]` 封装双端基础组件：`<ResponsiveDrawer>`（桌面右侧 Sheet / 移动底部 `vaul` Drawer）、`<Sparkline>` SVG 迷你走势、`<InfoPopover>` 口径提示、`Cmd+K` 全局快捷跳转面板
- [ ] **P1-15** `[Page]` 上线 **驾驶舱 (`/`)**：大盘/期货条、VIX + 自算四因子情绪仪表盘（含四分项展开与 CNN 对照）、SOX/SPX/IXIC 回撤追踪、市场宽度
- [ ] **P1-16** `[Page]` 上线 **板块与回撤 (`/sectors`)**：7 大赛道总览、资金轮动热度榜（`1w/1m/3m`）、板块成分股（桌面表格 / 移动紧凑卡片）
- [ ] **P1-17** `[Page]` 上线 **自选与关键点位 (`/watchlist`)**：个人自选增删改分组（单人上限 50）、52W/MA50/MA200 偏离盯盘、一键打开右侧/底部速览抽屉
- [ ] **P1-18** `[Page]` 上线 **风控工具箱 (`/tools`)**：回撤修复、仓位压测（本金仅存本地）、波动率仪表、复利计算器

---

## Phase 2：全池覆盖、筹码监控与事件日历

### 2.1 标普 500 + 纳指 100 全池与筛选/热力图
- [ ] **P2-01** `[Backend]` 实现 Tier 2 成分股（标普 500 + 纳指 100，~600 只）盘后日线与基础估值批量同步，写入 `market_snapshots`
- [ ] **P2-02** `[Page]` 上线 **板块热力图（`/sectors` 内 Tab）**：ECharts 定制暗色 Treemap（桌面双级全景 / 移动先行业大块再下钻）
- [ ] **P2-03** `[Page]` 上线 **股票筛选器（`/tools` 内 Tab）**：13 项条件过滤 + `TanStack Table` 虚拟滚动（移动端锁定首列横滑）

### 2.2 财报日历与 FRED 宏观
- [ ] **P2-04** `[Backend]` 实现财报日历同步任务、`earnings_archive` 归档（含赛后涨跌与背离自动判定）与 `/api/v1/calendar/feed.ics` 订阅流
- [ ] **P2-05** `[Page]` 上线 **日历与归档 (`/calendar`)**：月历视图（当前用户自选置顶标亮）、未来 7 天焦点榜、FRED 10 项宏观表、财报背离历史档案

### 2.3 筹码与内部人交易
- [ ] **P2-06** `[Backend]` 实现 `SecEdgarForm4Provider`（合规 `User-Agent` + XML 解析，过滤非公开市场交易）+ `domain/insider.py` 3 类异动规则（扎堆/大额/一把手）与静默期估算
- [ ] **P2-07** `[Backend]` 接入国会政客交易同步 + 启动 `archive_short_and_13f` 定时任务（半月度做空快照 + 季度 13F 快照）
- [ ] **P2-08** `[Page]` 上线 **筹码与内部人 (`/chips`)**：高管 Form 4 与异动筛选、政客交易、做空比例分布与逐期变化榜、13F 机构持股逐季变化榜

---

## Phase 3：深度个股档案、AI 快讯与主动告警

### 3.1 个股深度档案 (`/stock/:symbol`)
- [ ] **P3-01** `[Backend]` 实现 Tier 3 按需查股（`Singleflight` + 15 分钟缓存）+ 接入 SEC EDGAR XBRL（或 FMP）季度/年度三大报表与产业链关系数据
- [ ] **P3-02** `[Page]` 上线 **个股深度页 (`/stock/:symbol`)**：TradingView `lightweight-charts` 1 年 K 线+MA50/200、估值与同行对比、三大报表（移动端首列固定）、个股内部人与个人复盘笔记

### 3.2 AI 去噪快讯流
- [ ] **P3-03** `[Backend]` 实现精选 RSS + SEC 8-K 采集 + `LlmPort` 批量去噪与中文「大白话」一句话摘要任务，写入 `news_wire`
- [ ] **P3-04** `[Page]` 上线 **AI 快讯 (`/wire`)**：按自选股/赛道过滤、日期回看与浏览器原生 TTS 语音播报（可选）

### 3.3 多用户主动告警引擎
- [ ] **P3-05** `[Backend]` 实现 `FeishuNotifier` & `TelegramNotifier` + `alert_rules` 扫描器（挂在 `sync_tier1_quotes` 尾部，支持冷却防轰炸与 `alert_logs` 审计）
- [ ] **P3-06** `[Page]` 上线个人告警规则配置与推送通道测试 UI

### 3.4 生产上线与运维加固
- [ ] **P3-07** `[Ops]` 云主机部署 `docker compose --profile prod up -d`（Caddy 自动 HTTPS + 接口 Rate Limit）
- [ ] **P3-08** `[Ops]` 配置每日凌晨 `mongodump --gzip` 自动备份至对象存储（Cloudflare R2 / S3）并演练一次恢复
- [ ] **P3-09** `[PWA]` 补齐移动端 PWA 图标（192/512/maskable）与保守 Service Worker，真机验证 iOS Safari / Android Chrome 主屏安装体验
