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
- [x] **P0-08** 本地启动 MongoDB 7 实例，验证 `/api/v1/health` 返回 `mongo_connected: true` 且全部索引创建成功

---

## Phase 1：极速看盘 MVP（先数据与看板，登录模块后置）

### 1.1 核心股票池与上游数据适配器（Backend）
- [x] **P1-01** `[Data]` 维护初始种子配置 `data/seed_sectors.json`（12 大核心主题赛道 + 12 项跨资产基准）与 `data/ai_chain.json`（AI 产业链 8 大一级板块 × 43 二级细分赛道）
- [x] **P1-02** `[Backend]` 实现 `YahooMarketProvider`（分批拉取 573 只美股 1 年日线、5 年 VIX 与缓存市值）与 `sp500_loader.py`（标普 500 自动拉取与本地缓存）
- [x] **P1-03** `[Backend]` 实现 `FredMacroProvider`（零 Key 公开 CSV `fredgraph.csv` 自动回退，拉取 6 项核心宏观与高收益债利差）与 `CnnSentimentProvider`
- [ ] **P1-04** `[Backend]` 将手动触发的 `sync_overview` 接入 APScheduler 定时调度（按美股盘前/盘中/盘后自动节拍运行，当前已支持 `/api/v1/dashboard/sync` + `job_runs` 审计落盘）

### 1.2 纯函数量化领域引擎与单测（Backend `domain/`）
- [x] **P1-05** `[Domain]` 实现 `sentiment.py`：自算四因子情绪指数（VIX 1Y 分位 + SPX vs MA200 + 宽度 + 高收益债利差，含缺项权重归一化降级）+ 100% 单测
- [x] **P1-06** `[Domain]` 实现 `rotation.py`：板块回撤均值/中位数 + 资金轮动热度分（相对强弱 50% + 量能比 25% + MA50 宽度变化 25%）+ 100% 单测
- [x] **P1-07** ~~`[Domain]` `risk.py` 风控计算器~~ → **已决策砍掉**（独立回撤/复利/仓位压测工具实战低频，统一移除；不再建设独立 `/levels` 页面）

### 1.3 MVP 核心业务页面（PC-First + 移动端抽屉适配）
- [x] **P1-08** `[Shared UI]` 封装双端基础组件：`<Sparkline>` 可拉伸 SVG 迷你走势（`vectorEffect="non-scaling-stroke"`）、右侧 `StockDetailDrawer` 详情抽屉与可折叠「指标说明」图例条
- [x] **P1-09** `[Page]` 上线 **市场总览 (`/`)**：大盘/期货条、VIX + 自算四因子情绪仪表盘（含四分项展开与 CNN 对照）、SOX/SPX/IXIC 回撤追踪、市场宽度
- [x] **P1-09b** `[Page · 轻量补强]` 补强 **市场总览 (`/`)** 大盘/商品/加密卡片的「关键点位」密度：在卡片内与一键切换的「点位表」视图中补全 **EMA20 / MA50 / MA200 具体点位与偏离状态**（站上/跌破；EMA20 由快照 `levels.ema20` 提供，老快照回落 30 日收盘自算）、**52W 高低区间进度条**，彻底吸收原 `/levels` 核心价值
- [x] **P1-10** `[Page]` 上线 **板块与热力图 (`/sectors`)**：轻量 `d3-hierarchy` 双视角热力图（AI 产业链 8×43 按市值降序 + 12 核心主题 533 股 2 级大块下钻 + 券商 4+4 色板）、资金轮动热度榜（`1w/1m/3m`）、赛道成分股明细（桌面表 / 移动卡片 + 自选星标）
- [x] **P1-11** `[Page]` 上线并升级 **我的自选 (`/watchlist`)**：573 股自动补全 + Tier 3 `Singleflight` 按需拉取、分组管理（核心持仓/准备抄底/观察中）、盘前盘后报价、财报倒计时与高管静默期预警、顶部「站内提醒」与可折叠「指标说明」、**`RS 选 → E20 跟 → ADX 滤 → RSI 调` 四步决策体系**（含真实 OHLC Wilder `ADX(14)` / `RSI(14)` + 语义健康微徽章）、3 列 KPI、拉宽 30 日 Sparkline、以及右侧 `StockDetailDrawer`（估值快照 + 个人交易计划目标价/止损价/备注 + Yahoo/SEC 外链）
- [x] **P1-12a** `[Page]` 上线 **统一二级页：个股详情 (`/stock/:symbol`) — Tab 1「盘面与概况」** + 后端 `GET /api/v1/stocks/{symbol}`：
  - 消灭各模块抽屉重复建设（`/tools` 速览抽屉与 `/watchlist` 详情抽屉均保留 3 秒速览 + 新增 `完整个股页 ↗` 直达；`/stock/*` 继承「点位与选股」导航上下文）
  - **手写 SVG 蜡烛图**（1M/3M/6M/1Y 区间切换 + 成交量副图 + EMA20/MA50/MA200 叠加 + 个人目标买点/止损虚线 + 十字光标 OHLC tooltip）。**偏离原方案的 `lightweight-charts`**：canvas 渲染在非 Retina 屏字体发虚，且红涨绿跌/绿涨红跌切换需整图重建；手写 SVG 直接吃设计 token、主题切换零延迟，与热力图「放弃 ECharts 用原生渲染」同一取舍
  - **数据口径**：`daily_bars` 时序集合此前为空，故首屏按需从 Yahoo 拉 1Y 日线并落库（6h TTL、`Singleflight` 合并并发）；有日线时页内**所有**点位/偏离/RSI/ADX 一律由日线重算，保证图上均线与纸面数值永不打架，无日线才回落快照值
  - 四步体检条（`RS → E20 → ADX → RSI`，RS 与 E20 偏离走红涨绿跌、ADX/RSI 走中性色避免「坏=红」与中式涨跌色冲突）+ 个人交易计划（与 `/watchlist` 共享 `carlin-dash-watchlist` 本地存储并随自选一并镜像到云端 `user_watchlists`，计划线直接画在 K 线上）
  - 关键指标三栏（估值 / 盈利与成长 / 交易与筹码）+ 华尔街一致评级与低/中位/均值/高目标价区间条 + 全宽同赛道 Peers 对比表（复用快照池，按市值取前 8）
  - **遗留口径**：评级**分布直方图**需评级明细源（现仅一致评级 + 目标价区间，已在页内标注）；Tab 2/3 置灰并标「待接入」，见 P1-12c / P3-02
- [x] **P1-12b** `[Page · 紧随其后]` 上线 **点位与选股 (`/tools` 单表)** + 后端 `GET /api/v1/screener/universe`（彻底砍掉风控工具箱）：
  - **一张表搞定扫盘**：原本的「核心龙头点位 / 全池选股」双 Tab 已合并 —— 45 只核心龙头不再是独立入口，而是「范围」分桶里的一个选项（`全池 582 / 核心龙头 45 / AI 产业链 144 / 12 主题赛道`），少一次心智切换、少一套表格语法
  - 列集按原 Tab 1 的**平铺点位表**语法：`标的（★ + 龙头 + 语义徽章 + 细分赛道）` / `现价（今日涨跌胶囊 + 盘后小圆点）` / `30 日走势（拉伸 Sparkline + 1 月收益）` / `52W 区间滑轨（低–高 + 距高点）` / `MA50` / `MA200`（每列两行：点位在上、偏离在下，与市场总览点位表同一语法，按偏离排序）/ `RS → E20 → ADX → RSI`（2×2 胶囊，原 Tab 2 的技术指标块原样并入）/ `量能比` / `市值`
  - **EMA20 不单列**：它的偏离已经是四步块里的 `E20` 胶囊，再开一列等于同一个数字印两遍；MA50 / MA200 单列是因为那两条是**结构位**（点位本身是挂单与止损依据），EMA20 是**跟踪线**（看偏离即可）
  - 战术预设（`回踩 E20 买点` / `强趋势龙头` / `明显放量` / `跌破 MA50 预警` / `深跌超卖观察` / `全部标的`）+ 5 项离散分桶（范围/产业链/赛道、市值、均线、52W 回撤、量能）+ 折叠「更多筛选」（52W 位置 / 相对强弱）；每个胶囊带**分面命中数**（其余维度同时生效后的真实命中量）
  - 9 列显式固定宽度（实测 1190px 正好铺满、无横向滚动），点击行唤起右侧点位速览抽屉、抽屉内可直达 `/stock/:symbol`
  - **配色口径**：`metricStyles` 的健康色由硬编码 emerald/rose 改为 `--up/--down` —— 原来「E20 −6.81%」在四步块里显示红色、在相邻 EMA20 列里显示绿色，同一个数字两种颜色
  - **实现口径说明**：`近期量能比` 当前取数据层已落库的 `levels.vol_ratio_5_20`（5 日均量 / 20 日均量）；文档设想的 `10D / 63D` 口径需等 `daily_bars` 时序集合接入后再切换（见 P2-01）。`/stock/:symbol` 尚未上线，故行内入口为点击整行唤起右侧速览抽屉（不再挂内联「速览 ↗」链接）
- [x] **P1-12c** `[Page]` 补齐 `/stock/:symbol` **Tab 2「财报与三表」**：近 4–8 季 EPS 实际 vs 预期（Beat/Miss）、季度营收/利润率趋势条形图、年度/季度三大财务报表（Yahoo Finance 免费源）
- [ ] **P1-12d** `[Page + Job]` 上线 `/stock/:symbol` **零成本多空观点碰撞卡（Bull vs Bear）**：接入 Google AI Studio（Gemini Free Tier，0 元不绑卡）+ `yfinance`/Google News RSS，200 只热门股 5 天错峰轮询（每日 40 只，存 MongoDB `stock_narratives`）+ 冷门股按需缓存 + 财报/异动（`>=8%`）提前刷新 + 0-Key 纯数据对撞兜底 + `Google Finance ↗` 快捷外链

### 1.4 邀请制认证与小圈子治理（后置接入，准备对外分享给朋友前启用）
- [ ] **P1-13** `[Backend]` 实现 `users` / `invite_codes` / `user_preferences` MongoDB Repository、Argon2id + HttpOnly Cookie JWT 会话与 RBAC 依赖
- [ ] **P1-14** `[Backend]` 暴露 `/api/v1/auth/{register,login,logout,me}`、`/api/v1/admin/invites` 与 `create-admin` 初始化脚本
- [ ] **P1-15** `[Frontend]` 实现极简邀请码登录/注册页与 `/admin` 管理页（邀请码发放/吊销 + 定时任务 `job_runs` 监控与手动触发）

---

## Phase 2：全池覆盖、筹码监控与事件日历

### 2.1 标普 500 + AI 产业链全池与筛选/热力图
- [x] **P2-01** `[Backend]` 实现标普 500 + AI 产业链共 ~573 只美股日线与市值批量同步，写入 `market_snapshots` 并映射至 12 核心主题（533 股）与 561 股市场宽度
- [x] **P2-02** `[Page]` 上线双视角 **板块热力图（`/sectors`）**：`d3-hierarchy` 轻量 Treemap + 4+4 券商色板 + 2/3 级下钻
- [ ] **P2-03** `[Page]` 在 `/tools` 筛选器中补齐基本面指标（PE/PS/市值/做空比例/机构占比）与移动端首列固定横滑

### 2.2 财报日历与 FRED 宏观
- [x] **P2-04** `[Backend]` 实现财报日历同步任务、`earnings_archive` 归档（含赛后涨跌与背离自动判定）与 `/api/v1/calendar/feed.ics` 订阅流
- [x] **P2-05** `[Page]` 上线 **日历与归档 (`/calendar`)**：月历视图（当前用户自选置顶标亮）、未来 7 天焦点榜、FRED 宏观表、财报背离历史档案

### 2.3 筹码与内部人交易
- [x] **P2-06** `[Backend]` 实现 `SecEdgarForm4Provider`（合规 `User-Agent` + XML 解析，过滤非公开市场交易）+ `domain/insider.py` 3 类异动规则（扎堆/大额/一把手）与静默期估算
- [x] **P2-07** `[Backend]` 接入国会政客交易同步 + 做空监控与季度 13F 机构持股同步
- [x] **P2-08** `[Page]` 上线 **筹码与内部人 (`/chips`)**：高管 Form 4 与异动筛选、政客交易、做空比例分布与逐期变化榜、13F 机构持股逐季变化榜

---

## Phase 3：深度个股档案、AI 快讯与主动告警

### 3.1 个股深度档案增强（`/stock/:symbol` Tab 3 筹码挂载）
- [x] **P3-01** `[Backend]` 将 Phase 2 的 SEC Form 4 高管交易、前十大机构持股与做空回补数据挂载至 `/api/v1/chips/stock/{symbol}`
- [x] **P3-02** `[Page]` 补齐 `/stock/:symbol` **Tab 3「筹码与内部人」**（与 `/chips` 共用组件与数据源）

### 3.2 零 AI 成本去噪快讯流
- [x] **P3-03** `[Backend]` 实现 BubbleSeek (`t.me/s/BubbleSeekNews`) + SEC EDGAR 8-K 采集 + 纯规则去噪/标的提取/情绪分类引擎 (`domain/wire.py`)，写入 `wire_items`
- [x] **P3-04** `[Page]` 上线 **实时快讯与告警 (`/wire`)** Tab 1（60s 自动刷新、动态统计 pill、无限滚动、`/stock/:symbol` Tab 4、`/watchlist` 24h 提醒、`/` 最新快讯卡片级联）

### 3.3 主动事件告警引擎
- [x] **P3-05** `[Backend]` 实现飞书 Webhook & Telegram Bot 推送器 + 非盘中事件规则配置与 `wire_alert_logs` 审计
- [x] **P3-06** `[Page]` 上线 `/wire` Tab 2 告警规则开关、通道配置与测试推送 UI

### 3.4 生产上线与运维加固
- [ ] **P3-07** `[Ops]` 云主机部署 `docker compose --profile prod up -d`（Caddy 自动 HTTPS + 接口 Rate Limit）
- [ ] **P3-08** `[Ops]` 配置每日凌晨 `mongodump --gzip` 自动备份至对象存储（Cloudflare R2 / S3）并演练一次恢复
- [ ] **P3-09** `[PWA]` 补齐移动端 PWA 图标（192/512/maskable）与保守 Service Worker，真机验证 iOS Safari / Android Chrome 主屏安装体验（已上线 `https://d3f65tk4pdtgo6.cloudfront.net`，Chrome 可安装性校验 `installabilityErrors: []`、Service Worker 激活与离线外壳均通过；真机主屏安装体验待人工确认）
