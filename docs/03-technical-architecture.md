# Carlin-Dash 技术架构与高品味工程设计（MongoDB + 邀请制多用户版）

## 1. 为什么选用 MongoDB（客观评估与最佳实践）

在「异构金融档案 + 多用户并发读写 + 时序日线」的组合场景下，**MongoDB 7/8 是一个非常契合的选择**：

- **天然适配异构金融文档**：个股深度档案（估值/目标价/产业链/分红）、财报结果卡（多口径备注 + LLM 三要点）、SEC Form 4 / 13F 嵌套明细、AI 快讯与用户偏好，无需强拆十几张外键表或把 JSON 塞进 SQL 文本字段。
- **原生 Time Series Collections（时序集合）**：MongoDB 5.0+ 的时序集合专为 `daily_bars`（日线 OHLCV）和盘中报价流水设计，底层按列式压缩存储，范围查询极快，且支持 **原生 TTL 自动过期**（盘中快照 7 天自动清理，零手工维护）。
- **无单写者锁瓶颈**：后台高频采集写库与多个朋友并发修改自选、笔记、告警互不阻塞。
- **反模式红线（避免踩坑）**：
  1. **严禁**把 5 年历史日线塞进单只股票的超大嵌套数组里，必须独立存放在 Time Series 集合中。
  2. 所有批量入库统一走 `bulk_write`（`UpdateOne(..., upsert=True)`），禁止循环逐条写库。
  3. 启动期由代码幂等确保所有复合索引与唯一索引就绪（`ensure_indexes()`），拒绝无索引全表扫描。

---

## 2. 高技术品味工程原则（Craftsmanship Standards）

为了让 `carlin-dash` 成为一个真正优雅、长期可维护、读代码令人愉悦的工程项目，而非“脚本拼凑品”，全栈贯彻以下 **6 条核心工程原则**：

1. **六边形 / 清晰分层架构（Clean & Hexagonal Architecture）**
   - `domain/`（纯业务逻辑与量化计算引擎：四因子情绪、轮动热度分、Form 4 异动检测、回撤与波动率公式）——**零数据库、零网络、零框架依赖，100% 纯函数与不可变值对象，单元测试毫秒级跑完**。
   - `ports/`（`typing.Protocol` 抽象契约：`MarketDataPort`、`MarketRepoPort`、`UserRepoPort`、`NotifierPort`、`LlmPort`）。
   - `adapters/`（外部实现：MongoDB 异步仓储、Yahoo/FRED/SEC 数据适配器、飞书/Telegram 推送适配器）。
   - `application/`（用例编排与定时同步管道）。
   - `interfaces/`（FastAPI HTTP 路由、鉴权依赖与 OpenAPI 契约导出）。
2. **端到端强类型契约（Single Source of Truth）**
   - 后端全部采用 **Pydantic v2** 严格校验输入输出与 MongoDB 文档映射。
   - 前端通过 **`openapi-typescript` + `openapi-fetch`** 直接从 FastAPI 生成的 `openapi.json` 自动产出 TypeScript 类型与请求客户端——**后端改一个字段，前端编译期立即报错**，彻底消灭手写接口类型与 `any`。
3. **读写分离与离线预计算（Zero Blocking Upstream）**
   - Web API 永远只读 MongoDB 预计算快照，目标 P99 < 50ms；多人同时刷首页对上游数据源的请求数为 **0**。
   - 针对 Tier 3 临时查股，内存层实现 **Singleflight（请求合并）+ TTL 缓存**，防止多人同时搜索同一只冷门股打穿上游。
4. **工程韧性与原子性（Resilience & Observability）**
   - 上游拉取统一包裹 **Token Bucket 限流 + 指数退避重试（`tenacity`）**。
   - **永不用脏/空数据覆盖已有好数据**：采集失败只记录到 `job_runs` 审计表并保留上一份有效快照。
   - 全链路 **结构化 JSON 日志（`structlog`）** + `request_id` / `job_run_id` 贯通。
5. **时间与精度铁律（UTC-Everywhere & Tabular Nums）**
   - 后端与 MongoDB 内所有时间戳严格存储 **UTC `datetime(tzinfo=timezone.utc)`**，仅在前端展示层按用户时区（本地/美东/美西/北京）格式化，彻底消灭夏令时错乱。
   - 前端所有金融数字强制 `font-variant-numeric: tabular-nums`，价格刷新不抖动；交互全部用骨架屏 + 乐观更新，告别生硬的「加载中…」。
6. **零妥协代码质量门禁（DX & CI）**
   - 后端：`uv` + `ruff`（lint & format）+ `mypy --strict` + `pytest`（`domain/` 核心公式 100% 单测覆盖）。
   - 前端：`pnpm` + `biome` + `tsc --noEmit` + Feature-Sliced 模块化目录。
   - 根目录提供 `justfile` / `Makefile` 一键完成校验、类型生成与本地启动。

---

## 3. 总体系统架构图

```mermaid
flowchart LR
    subgraph External["外部数据源 (可插拔 Adapters)"]
        Y["Yahoo Finance / Polygon / FMP"]
        F["FRED Macro API"]
        S["SEC EDGAR (Form4 / XBRL)"]
        C["CNN Fear & Greed + RSS"]
        L["LLM API (去噪与摘要)"]
    end

    subgraph AppCore["后端服务 (Python 3.12 · FastAPI + Clean Architecture)"]
        SCHED["APScheduler 调度管道\n(Singleflight / 限流 / 重试)"]
        DOMAIN["Domain 纯量化引擎\n(情绪/轮动/异动/风控)"]
        API["FastAPI REST API (/api/v1/*)\n邀请制鉴权 + RBAC + OpenAPI"]
        NOTIFY["多用户 Webhook 告警引擎"]
    end

    subgraph Storage["MongoDB 7/8 (PyMongo Async / Motor)"]
        TS[("Time Series 集合\ndaily_bars / quote_ticks")]
        SHARED[("全站共享集合\nsymbols / metrics / sentiment\ninsider / earnings / wire")]
        USERDB[("用户私有集合 (按 user_id 隔离)\nusers / invite_codes / watchlists\npreferences / alert_rules")]
        AUDIT[("运维审计集合\njob_runs / alert_logs")]
    end

    subgraph Frontend["前端工作台 (React 19 + Vite + TS · 纯 SPA)"]
        GEN["openapi-typescript 自动强类型客户端"]
        UI["7 大工作区 + /stock/:symbol + /admin"]
    end

    Y & F & S & C & L --> SCHED
    SCHED --> DOMAIN --> TS & SHARED & AUDIT
    SCHED --> NOTIFY --> AUDIT
    TS & SHARED & USERDB & AUDIT --> API
    API <--> GEN <--> UI
```

---

## 4. 技术栈选型

| 层级 | 推荐选型 | 选型理由 |
| :--- | :--- | :--- |
| **后端语言与框架** | **Python 3.12 + FastAPI + Pydantic v2** | 金融量化库生态最强，原生异步 + 自动 OpenAPI 契约驱动前端强类型 |
| **数据库与驱动** | **MongoDB 7/8 + PyMongo Async（或 Motor）** | 文档模型契合异构金融数据；原生 Time Series + TTL 索引极省心；避免过重 ODM 黑盒，手写轻量强类型 Repository 更干净可控 |
| **任务调度与韧性** | **APScheduler 4 / AsyncIOScheduler + `tenacity` + `structlog`** | 同进程轻量异步调度（小圈子零额外中间件依赖），具备完整重试、限流与任务审计 |
| **鉴权与安全** | **Argon2id 密码哈希 + HttpOnly Secure Cookie（JWT / Session）+ 邀请码** | 安全且无状态/轻量，杜绝 XSS 窃取 Token，无公开注册入口 |
| **前端技术栈** | **React 19 + Vite + TypeScript + Tailwind CSS + shadcn/ui** | 纯 SPA 零水合闪烁；配合 Design Tokens 优雅切换深浅色与红绿涨跌 |
| **前端图表与状态** | **`d3-hierarchy` (~4KB) + 纯 React/SVG + Lightweight Charts (Phase 3) + TanStack Query + Zustand** | 放弃 1MB 笨重的 ECharts：用 4KB `d3-hierarchy` 算 Squarified Treemap 坐标 + 原生 DOM 渲染（Retina 锐利、零 Canvas 模糊、原生响应 CSS 变量），手写 30 行 SVG `<Sparkline>`，Phase 3 个股 K 线用 TradingView `lightweight-charts` |
| **代码质量与构建** | **`uv` + `ruff` + `mypy --strict` + `pytest` ｜ `pnpm` + `biome` + `openapi-typescript`** | 现代极速工具链，确保代码风格、类型安全与可维护性拉满 |

---

## 5. MongoDB 集合与索引设计

### 5.1 Time Series 时序集合（高效列存压缩）
1. **`daily_bars`**（`timeField: "ts"`, `metaField: "symbol"`, `granularity: "hours"`）
   - 文档：`{ ts: UTCDate, symbol: "NVDA", o, h, l, c, adj_c, v }`
   - 用途：5 年日线 OHLCV，支撑 MA50/200、52W 回撤、VIX 5 年分位与仓位压力测试。
2. **`quote_ticks`**（`timeField: "ts"`, `metaField: "symbol"`, `granularity: "minutes"`, **`expireAfterSeconds: 604800`**）
   - 文档：`{ ts: UTCDate, symbol, price, change_pct, pre_price, post_price, volume, market_state }`
   - 用途：盘中 2 分钟级轨迹，**7 天后自动 TTL 清理**。

### 5.2 全站共享业务集合（Shared Market Collections）
3. **`symbols`**：标的元数据与股票池分层
   - 唯一索引：`{ symbol: 1 }`；复合索引：`{ tier: 1, sector: 1 }`
   - 字段：`symbol, name, name_cn, sector, subsector, tier, is_sp500, is_ndx100, market_cap, chain_tags[], updated_at`
4. **`market_snapshots`**（核心预计算宽表，每只标的一份最新快照）
   - 唯一索引：`{ symbol: 1 }`；筛选器复合索引：`{ sector: 1, market_cap: -1 }`、`{ drawdown_52w_pct: 1 }`、`{ pe_ttm: 1 }`
   - 字段：`symbol, as_of_date, quote: { price, change_pct, pre, post, fetched_at }, levels: { high_52w, low_52w, drawdown_52w_pct, ma50, ma200, dist_ma50_pct, dist_ma200_pct }, returns: { w1, m1, m3 }, fundamentals: { pe_ttm, pe_fwd, ps_ttm, div_yield }, chips: { short_pct_float, inst_own_pct }`
5. **`market_sentiment_daily`**：每日四因子情绪 + CNN 对照 + 市场宽度
   - 唯一索引：`{ trade_date: -1 }`
6. **`sector_rotation_daily`**：每日板块回撤与资金轮动热度榜
   - 唯一索引：`{ trade_date: -1, sector_key: 1, horizon: 1 }`
7. **`insider_trades`**：SEC Form 4 + 国会政客交易
   - 唯一索引：`{ source_type: 1, external_id: 1 }`；查询索引：`{ filing_date: -1 }`、`{ symbol: 1, filing_date: -1 }`、`{ signal_tags: 1, filing_date: -1 }`
8. **`short_interest_archive`** & **`institutional_archive`**：半月度做空与季度 13F 永久归档
   - 唯一索引：`{ symbol: 1, settlement_date: -1 }` / `{ symbol: 1, report_quarter: -1 }`
9. **`earnings_archive`**：财报日历 + 实际/预期 + 赛后涨跌 + 背离标记 + LLM 三要点
   - 唯一索引：`{ symbol: 1, report_date: -1 }`；日历查询索引：`{ report_date: 1 }`
10. **`macro_fred_series`**：FRED 10 项宏观时间序列
    - 唯一索引：`{ series_id: 1, obs_date: -1 }`
11. **`news_wire`**：AI 去噪快讯流（可配 180 天 TTL 或永久归档）
    - 唯一索引：`{ url_hash: 1 }`；查询索引：`{ published_at: -1 }`、`{ symbols: 1, published_at: -1 }`

### 5.3 用户私有与治理集合（User-Scoped & Ops Collections）
12. **`users`**：`{ _id, email, username, password_hash, role ["admin"|"member"], status, last_active_at, created_at }`（唯一索引 `email`, `username`）
13. **`invite_codes`**：`{ code, created_by, max_uses, used_count, expires_at, revoked }`（唯一索引 `code`）
14. **`user_watchlists`**：`{ user_id, symbol, in_watchlist, sort_order, group_name?, target_buy?, stop_loss?, note?, plans_synced_at?, updated_at, created_at }`（唯一复合索引 `{ user_id: 1, symbol: 1 }`，并集同步索引 `{ symbol: 1 }`；`in_watchlist=false` 表示仅保存交易计划的非自选标的）
15. **`user_preferences`**：`{ user_id, theme, timezone, color_scheme, default_horizon, notify_channels: { feishu_webhook?, telegram_chat_id?, email? } }`（唯一索引 `user_id`）
16. **`alert_rules`**：`{ _id, user_id, symbol, metric, op, threshold, cooldown_minutes, enabled, last_triggered_at }`（索引 `{ enabled: 1, symbol: 1 }`, `{ user_id: 1 }`）
17. **`alert_logs`**：`{ user_id, rule_id, triggered_at, payload, channel, status, error }`（TTL 索引 `triggered_at` 90 天过期）
18. **`job_runs`**：`{ job_name, run_id, started_at, finished_at, duration_ms, status, processed_count, failed_symbols[], error_message }`（TTL 索引 30 天过期，供 `/admin` 监控）

---

## 6. 高品味仓库目录结构

```text
carlin-dash/
├── docs/                                # 策划案、业务架构与技术架构文档
├── backend/                             # Python 3.12 · Clean Architecture
│   ├── src/carlin_dash/
│   │   ├── domain/                      # 【纯函数核心】量化模型与业务规则 (零外部依赖)
│   │   │   ├── metrics.py               # EMA20/MA50/MA200、Wilder RSI(14)/ADX(14)、四步信号合成
│   │   │   ├── sentiment.py             # 四因子情绪算法
│   │   │   ├── rotation.py              # 资金轮动热度分算法
│   │   │   ├── insider.py               # Form 4 异动与静默期规则
│   │   │   └── models.py                # 不可变领域值对象
│   │   ├── ports/                       # 抽象协议 (MarketDataPort, RepoPort, NotifierPort)
│   │   ├── adapters/                    # 外部适配器
│   │   │   ├── mongo/                   # PyMongo Async 连接、索引初始化与强类型仓储
│   │   │   ├── providers/               # yahoo.py, fred.py, sec.py, cnn.py, rss.py
│   │   │   ├── llm/                     # OpenAI/Gemini 兼容摘要适配器
│   │   │   └── notifiers/               # feishu.py, telegram.py
│   │   ├── application/                 # 用例编排、Singleflight、定时调度管道
│   │   │   ├── jobs/                    # 7 个标准定时任务 + job_runs 审计装饰器
│   │   │   └── services/                # Auth / Watchlist / Screener / Alert 服务
│   │   ├── interfaces/                  # FastAPI HTTP 层
│   │   │   └── http/v1/                 # 版本化路由 + Pydantic Schema + RBAC 依赖
│   │   └── core/                        # Settings (pydantic-settings), structlog, security
│   ├── tests/                           # unit/ (100% 覆盖 domain/) + integration/
│   └── pyproject.toml                   # uv + ruff + mypy --strict + pytest
├── frontend/                            # React 19 + Vite + TS · Feature-Sliced
│   ├── src/
│   │   ├── api/                         # 自动生成的 schema.d.ts + openapi-fetch 客户端
│   │   ├── features/                    # 按业务域内聚 (组件 + hooks + 状态在一起)
│   │   │   ├── auth/                    # 邀请码注册与登录
│   │   │   ├── dashboard/               # 驾驶舱
│   │   │   ├── sectors/                 # 板块回撤、轮动、热力图与产业链
│   │   │   ├── watchlist/               # 自选股与关键点位
│   │   │   ├── calendar/                # 财报日历与历史背离归档
│   │   │   ├── chips/                   # 内部人、做空与 13F
│   │   │   ├── tools/                   # 筛选器与风控工具箱
│   │   │   ├── wire/                    # AI 快讯与个人告警配置
│   │   │   ├── stock-detail/            # /stock/:symbol 深度档案
│   │   │   └── admin/                   # 邀请码与任务健康监控
│   │   ├── shared/                      # Design Tokens、基础 UI、图表封装、时区/数字格式化
│   │   └── app/                         # 路由、QueryClient、Layout、Cmd+K 命令面板
│   └── package.json
├── docker/                              # Dockerfile (前后端多阶段构建) + Caddyfile
├── docker-compose.yml                   # App + MongoDB 7 + Caddy 一键编排
├── justfile                             # 一键命令: dev / check / gen-api / test / deploy
└── README.md
```

---

## 7. API 契约与部署安全

### 7.1 核心 API 契约（`/api/v1`）
- **已上线核心接口**：
  - `GET /api/v1/health` — 系统与 MongoDB 连通性探针
  - `GET /api/v1/dashboard/overview` & `POST /api/v1/dashboard/sync` — 市场总览聚合快照（含 12 基准、四因子情绪、VIX 5 年分位、561 股宽度、12 赛道、领涨/领跌 Top 5、FRED 6 宏观）与 `Singleflight` 防重同步触发
  - `GET /api/v1/sectors/workspace` — 双视角板块工作台（AI 产业链 8×43 按市值降序 + 12 核心主题 533 股全覆盖 + `1w/1m/3m` 资金轮动热度榜）
  - `GET /api/v1/watchlist/quotes` & `GET /api/v1/watchlist/search` — 自选战术点位（含盘前/盘后报价、财报倒计时与静默期、`RS(vs QQQ 1M) / EMA20 / OHLC Wilder ADX(14) / Wilder RSI(14)` 四步信号、Fwd/TTM PE 与目标价、6h MongoDB 富化缓存、Tier 3 `Singleflight` 按需拉取）与 573 股实时联想
  - `GET /api/v1/auth/watchlist` & `PUT /api/v1/watchlist/symbols` — 登录用户**自选代码 + 交易计划**云端同步（MongoDB `user_watchlists`，每标的一条文档：`in_watchlist` / `sort_order` / `group_name` / `target_buy` / `stop_loss` / `note` / `plans_synced_at`）：前端 `localStorage` 仅作即时缓存，登录后 `WatchlistSyncBridge` 自动拉取并回填（`plans_synced=false` 的历史数据保留本地计划并回种），每次增删自选或修改分组/买点/止损/备注都写入云端并带指数退避重试，自选页显示「已入云端 / 入库中… / 未入库 · 重试」；非自选标的的交易计划以 `in_watchlist=false` 文档保存，后台热同步与管理员自选计数仅统计 `in_watchlist != false` 的文档
  - `GET /api/v1/calendar/feed.ics` — 公开 `.ics` 订阅流（`symbols` / `include_earnings` / `include_macro` / `include_8k` / `scope=all|universe` / `past_days=7` / `future_days=90`）；`scope=universe` 仅保留 `market_snapshots` 覆盖的追踪池标的（剔除 ≥$1B 的全市场补录）；默认仅输出 `[today_ET-7d, today_ET+90d]` 窗口内事件（避免历史归档全部灌进系统日历），宏观事件按 `(开始时间, 标题)` 去重。日历身份随内容动态生成：仅财报 → `X-WR-CALNAME:Carlin Dash · 财报日历` + `X-APPLE-CALENDAR-COLOR:#2563EB`（事件 `COLOR:#2563EB` 蓝）；仅宏观 → `Carlin Dash · 宏观数据` + `#F59E0B`（橙）；合并 → 原日历名 + `#3B82F6`。前端「订阅 .ics」为下拉菜单：财报日历（蓝）/ 宏观数据（橙）/ 合并为一个日历（单色），均走 `webcal://` 订阅（iOS 日历按「日历」着色、不识别逐事件颜色，分别订阅即得蓝 / 橙两个独立日历）；下载按钮仍跟随界面当前筛选
- **行情时段 DTO 契约（全站统一）**：选股 / 赛道成分股 / 自选 / 个股详情接口统一输出 `price`（最近常规时段收盘价或盘中实时价）、`change_pct`（常规时段涨跌幅，延伸时段即「昨收涨跌」）、`ext_session`（`pre` / `post` / `overnight` / `null`）、`ext_price`、`ext_change_pct`。`market_snapshots.ext_quote` 统一由 `application/services/ext_quotes.py` 刷新：主源为 CNBC 报价服务（`quote.cnbc.com/.../restQuote/symbolType/symbol`，80 只/请求、4 并发，`ExtendedMktQuote.type` 取 `PRE_MKT` / `POST_MKT`，`last_time` 精确到秒，覆盖夜盘 Blue Ocean ATS 成交；`BRK-B` → `BRK.B` 类股代码自动转换；`POST_MKT_PREV` 等上一时段打印一律丢弃），CNBC 未收录或缺少延伸报价的标的自动回退 Yahoo 批量报价接口（`v7/finance/quote`，仅 `marketState` 为 `PRE` / `POST` / `POSTPOST` 时记录，`REGULAR` / `CLOSED` / `PREPRE` 下的旧 `postMarketPrice` 一律丢弃）；常规与休市时段不发外部请求。落库字段 `{session, price, change_pct, quote_date, fetched_at}` + 文档级 `ext_checked_at`（2 分钟 TTL）；`quote_date` 为延伸成交所属的 ET 交易日（夜盘 `00:00–04:00` 的成交归属前一交易日，`20:00–24:00` 归属当日），读取时由 `domain/market_session.py` 的 `current_ext_quote(doc)` 校验 `quote_date == 当前 ET 交易日` 且时段匹配（夜盘 `20:00–04:00 ET` 优先 `overnight` 成交，无夜盘成交的标的回退当日 `post` 报价），历史旧缓存自动过滤。前端由 `resolveQuoteSession(quote, session)` 按当前 ET 时段决定展示与排序口径（夜盘以「夜盘」标签展示），规范详见 `docs/04-ui-design-system.md` §4.7。
- **盘中实时报价叠加（`application/services/live_quotes.py`）**：`market_snapshots.quote` 由 5/10 分钟 cron 基于 Yahoo 日线重算，开盘后第一次同步可能仍拿到上一交易日的日线，导致 09:30 ET 后数分钟仍显示昨收/昨日涨跌幅。常规时段内所有读取接口（`/screener/universe`、`/sectors/workspace`、`/watchlist/quotes`、`/stocks/{symbol}`、`/chain/*`、`/dashboard/overview`）在内存中叠加 CNBC 批量盘中报价（主字段 `last` / `change` / `change_pct` / `last_time`，`curmktstatus=REG_MKT`，80 只/请求、4 并发；`last_time` 必须落在当前 ET 常规时段且距今 ≤30 分钟，否则丢弃），不落库；缓存 30 秒 TTL + `Singleflight`，读取最多等待 2 秒，超时回退到 10 分钟内的上次叠加值或快照。叠加时按 `new_price / old_price` 同步缩放 `returns`（w1/m1/m3）、重算 `drawdown_52w_pct` 与均线偏离、更新 `high_52w/low_52w`、替换 `sparkline_30d` 与 `candles_30d` 末点，保证整份 payload 口径一致。`hot_sync` 先落库行情再拉取慢速基本面富化，且仅在延伸时段刷新 `ext_quote`。前端选股/产业链/个股详情在常规时段每 60 秒轮询。
- **下一步即将上线接口（优先顺序）**：
  1. `GET /api/v1/stocks/{symbol}` — 统一二级页深度详情接口（聚合盘前盘后、财报倒计时与静默期、1 年 OHLCV K 线与 EMA20/MA50/MA200、`RS/E20/ADX/RSI` 四步体检、三栏关键财务与估值指标、分析师评级分布与高低均目标价、同细分赛道 Peers 对比、以及后续财报三表与筹码数据，带 MongoDB 分级缓存 + Tier 3 `Singleflight`）
  2. `GET /api/v1/screener` — 573 股全池选股接口（支持一键战术预设、AI 产业链/12 赛道、离散分桶过滤、近期量能比、排序与分页）
- **后续阶段接口（Phase 2–3）**：`GET /calendar` & `/calendar/feed.ics`、`GET /chips/{insider|shorts|ownership}`、`GET /wire`、`CRUD /me/alerts`、`POST /auth/*` & `CRUD /admin/invites`

### 7.2 生产部署与安全基线
1. **Docker Compose 三件套**：`carlin-app`（FastAPI 托管静态编译后的前端 + 后台调度器）+ `mongodb:7`（持久化卷 + 仅内网暴露端口）+ `caddy`（自动签发 HTTPS 证书 + 反向代理 + 基础 Rate Limit）。
2. **隐私与防爬虫**：配置 `robots.txt` 全站 `Disallow: /`，未登录仅展示极简登录页，所有业务 API 默认要求有效会话 Cookie。
3. **每日自动备份**：Cron 每日凌晨执行 `mongodump --gzip --archive`，保留最近 14 天本地备份并同步一份至对象存储（如 Cloudflare R2 免费档），保障历史归档资产永不丢失。
