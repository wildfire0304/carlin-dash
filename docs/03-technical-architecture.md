# Carlin-Dash 技术架构与工程设计

## 1. 核心架构设计原则

针对公网美股看板「页面慢、接口反复卡加载、SSR 水合闪烁崩溃」三大通病，Carlin-Dash 在技术层面确立 4 条铁律：

1. **读写彻底分离（离线预计算 + 读库秒开）**：前端 **永远不直接等待** 上游 Yahoo/FRED/SEC 接口响应。所有外部数据由后台调度器（Worker）按周期拉取、清洗、预计算并落盘到数据库；Web API 层只负责查库与组装 JSON，目标接口 P99 响应时间 **< 50ms**。
2. **纯 SPA 零水合闪烁**：个人自用系统无需给搜索引擎做 SSR，前端采用 **React + Vite + TypeScript 纯 SPA**，主题、时区、红涨绿跌、自选筛选状态全部走本地存储 + API 同步，彻底消灭 Next.js SSR/CSR 状态不一致导致的 React Hydration 报错与界面跳动。
3. **单一轻量持久化（SQLite WAL 模式起步）**：单用户场景下不需要折腾复杂的微服务、Redis、Kafka 或独立集群。采用 **SQLite（开启 WAL 模式）** 即可轻松支撑百万行级日线与事件查询，备份只需拷贝一个 `.db` 文件；未来如需迁移至 PostgreSQL / Supabase，通过 SQLAlchemy / Drizzle ORM 零痛切换。
4. **数据源可插拔（Provider 抽象层）**：所有外部数据采集统一通过 `BaseMarketProvider` 接口封装，内置速率限制、指数退避重试与降级回退，便于后续无缝切入券商 OpenAPI 或 FMP。

---

## 2. 总体系统架构图

```mermaid
flowchart LR
    subgraph External["外部数据源 (可插拔)"]
        Y["Yahoo Finance / 券商 OpenAPI"]
        F["FRED Macro API"]
        S["SEC EDGAR (Form4 / XBRL)"]
        C["CNN Fear & Greed + RSS"]
        L["LLM API (摘要/去噪)"]
    end

    subgraph Worker["后台采集与预计算引擎 (Python + APScheduler)"]
        J1["高频任务 (1-5m): Tier1 实时报价 + 告警检测"]
        J2["日频任务 (盘后): 全池日线 + 情绪/轮动/宽度/筛选宽表"]
        J3["事件任务 (小时/半月/季): Form4 / 财报 / 做空&13F快照 / AI快讯"]
    end

    subgraph Storage["持久化层 (SQLite WAL)"]
        DB[("carlin_dash.db\n行情/日线/指标/筹码/归档/自选")]
    end

    subgraph Backend["API 服务层 (FastAPI)"]
        API["REST API (/api/v1/*) + .ics 日历流"]
        ALERT["Webhook 告警推送 (飞书/Telegram/微信)"]
    end

    subgraph Frontend["前端工作台 (React + Vite + TS)"]
        UI["7 大工作区 + /stock/:symbol + Cmd+K"]
    end

    Y & F & S & C --> Worker
    L --> J3
    J1 & J2 & J3 --> DB
    J1 --> ALERT
    DB --> API
    API --> UI
```

---

## 3. 技术栈选型

| 层级 | 推荐选型 | 选型理由 |
| :--- | :--- | :--- |
| **后端 API & 采集引擎** | **Python 3.12 + FastAPI + APScheduler** | Python 在金融量化生态（`yfinance`、`pandas`/`polars`、`edgartools`、`fredapi`）拥有绝对优势，API 与定时计算共用一套代码库，维护成本最低 |
| **数据库 & ORM** | **SQLite (WAL 模式) + SQLAlchemy 2.0 + Alembic** | 零运维、单文件便携备份、读写并发足够单人使用；保留平滑升级 PostgreSQL 的能力 |
| **前端框架** | **React 19 + Vite + TypeScript** | 纯 SPA 极速开发与秒开体验，无 SSR 水合心智负担 |
| **UI 与图表组件** | **Tailwind CSS + shadcn/ui + ECharts / Lightweight Charts** | ECharts 完美覆盖 Treemap 板块热力图、旭日图（产业链）、仪表盘（情绪）、柱状图（轮动）；TradingView 开源的 `lightweight-charts` 负责个股 K 线与 MA50/200 叠加 |
| **数据请求与状态** | **TanStack Query (React Query) + Zustand** | 自动管理前端缓存、静默后台刷新、错误重试与乐观更新；Zustand 管理主题/时区/红绿配色偏好 |
| **部署方式** | **Docker Compose（单容器或前后端双容器）** | 本地 Mac 开机自启，或部署在任意一台 2C2G 轻量云主机（搭配 Caddy/Nginx 自动 HTTPS + Cloudflare Access / Basic Auth 保护） |

---

## 4. 核心数据表结构设计（SQLite）

为了支持秒级查询与历史回溯，数据库按「元数据 / 行情 / 预计算指标 / 筹码归档 / 个人配置」划分核心表：

### 4.1 标的与股票池 (`symbols`)
- `symbol` (PK), `name`, `name_cn`, `sector`, `subsector`, `industry_tag`
- `tier` (`1`=核心盯盘, `2`=标普/纳指成分, `3`=按需扩展)
- `is_sp500`, `is_ndx100`, `is_watchlist`, `market_cap`, `updated_at`

### 4.2 实时报价快照 (`quotes_latest`)
- `symbol` (PK), `price`, `change_pct`, `pre_market_price`, `post_market_price`, `volume`, `dollar_volume`, `market_state`, `fetched_at`

### 4.3 历史日线 (`daily_bars`)
- 联合主键 `(symbol, trade_date)`
- `open`, `high`, `low`, `close`, `adj_close`, `volume`
- *索引*：`(symbol, trade_date DESC)`，用于秒算 52W 高低点、回撤、MA50/MA200、波动率与压力测试。

### 4.4 预计算指标宽表 (`daily_metrics_snapshot`)
- `symbol` (PK), `as_of_date`, `close`, `high_52w`, `low_52w`, `drawdown_52w_pct`, `ma50`, `ma200`, `dist_ma50_pct`, `dist_ma200_pct`, `ret_1w`, `ret_1m`, `ret_3m`, `vol_ratio_5_20`, `pe_ttm`, `pe_fwd`, `ps_ttm`, `div_yield`, `short_pct_float`, `inst_own_pct`
- *用途*：直接支撑「股票筛选器」「关键点位」「板块回撤」「热力图」，前端查询无需任何实时聚合计算。

### 4.5 每日市场温度与情绪 (`market_sentiment_daily`)
- `trade_date` (PK), `composite_score`, `regime`, `vix_close`, `vix_score`, `sp500_trend_score`, `breadth_ma50_pct`, `breadth_score`, `hy_oas_value`, `hy_oas_score`, `cnn_score`, `advancers`, `decliners`, `unchanged`

### 4.6 板块轮动预计算 (`sector_rotation_daily`)
- 联合主键 `(trade_date, sector_key, horizon)`（`horizon` = `1w` / `1m` / `3m`）
- `stock_count`, `avg_drawdown`, `median_drawdown`, `rel_return_vs_spy`, `vol_change_ratio`, `breadth_delta`, `heat_score`, `regime_tag`, `worst_symbol`

### 4.7 筹码与历史归档表
- `insider_trades`：`(id, symbol, filing_date, trade_date, insider_name, title, tx_type, shares, price, value_usd, source_type [form4/congress], filing_url, signal_tags)`
- `short_interest_archive`：`(symbol, settlement_date, short_pct_float, shares_short, days_to_cover)` — 半月度自动归档
- `institutional_archive`：`(symbol, report_quarter, inst_own_pct, holder_count, top3_holders_json)` — 季度自动归档
- `earnings_calendar_archive`：`(symbol, report_date, timing [BMO/AMC], eps_est, eps_actual, rev_est, rev_actual, verdict [beat/mixed/miss], post_move_pct, is_divergence, ai_summary_cn, press_release_url)`
- `macro_fred_series`：`(series_id, obs_date, value, yoy_pct, mom_pct)`

### 4.8 AI 快讯与告警表
- `news_wire`：`(id, published_at, source, category, symbols_json, title_en, summary_cn, plain_cn, priority, url, is_read)`
- `alert_rules` & `alert_logs`：规则条件（如 `symbol=^VIX, metric=price, op=>, threshold=25`）、冷却时间（避免重复轰炸）、推送渠道与发送状态。

---

## 5. 定时采集与调度引擎设计

所有任务由 `APScheduler`（或系统 Cron）统一编排，严格区分美股交易时段（支持夏令时/冬令时自动识别）：

| 任务名称 | 触发频率 | 执行内容 | 耗时预估 |
| :--- | :--- | :--- | :---: |
| `sync_tier1_quotes` | 美股盘前/盘中/盘后每 **2 分钟** | 批量拉取 Tier 1 (~80 只) 实时价更新 `quotes_latest`，并立即跑一遍 `alert_rules` 检测 | ~1–2s |
| `sync_daily_close` | 每个交易日美东 `16:30`（收盘后 30 分钟） | 批量拉取 Tier 1+2 (~600 只) 当日日线，一次性重算 `daily_metrics_snapshot`、`market_sentiment_daily`、`sector_rotation_daily` | ~15–30s |
| `sync_macro_fred` | 每日美东 `09:00` & `18:00` | 拉取 FRED 10 项宏观序列 + CNN Fear & Greed | ~3s |
| `sync_insider_form4` | 每日每 **2 小时** | 增量拉取 SEC EDGAR Form 4（限定 Tier 1+2 公司）并计算 3 类异动标签 | ~5–10s |
| `sync_earnings_calendar` | 每日 `07:00` & `21:00` | 更新未来 30 天财报日程，盘后核对当日已发财报结果并触发 LLM 生成中文 3 要点 | ~10s |
| `archive_short_and_13f` | 每月 1 日、16 日（做空）；每季度 13F 窗口（机构） | 将快照永久写入 `short_interest_archive` 与 `institutional_archive` | ~20s |
| `sync_ai_wire` | 每 **30 分钟** | 抓取精选 RSS + SEC 8-K，过滤掉与股票池无关的噪音，批量调用 LLM 生成中文大白话摘要 | ~5–10s |

---

## 6. REST API 契约概览

统一前缀 `/api/v1`，所有列表接口返回 `updated_at` 与 `data_source` 元信息，前端清晰展示数据新鲜度：

- `GET /api/v1/dashboard/overview` — 驾驶舱聚合接口（大盘、VIX、四因子情绪、大盘回撤、市场宽度、当日焦点财报）
- `GET /api/v1/sectors/overview?horizon=1m` — 7 大赛道回撤 + 资金轮动热度榜
- `GET /api/v1/heatmap?universe=sp500` — 市值加权热力图树形结构
- `GET /api/v1/watchlist` & `POST/DELETE /api/v1/watchlist/{symbol}` — 自选股管理与一页盯盘宽表
- `GET /api/v1/screener` — 支持市值、PE、回撤、MA50/200 偏离、板块、做空比例等多维过滤与排序
- `GET /api/v1/calendar?month=2026-12` & `GET /api/v1/calendar/feed.ics` — 财报月历、宏观表与 `.ics` 订阅
- `GET /api/v1/chips/insider` / `GET /api/v1/chips/shorts` / `GET /api/v1/chips/ownership` — 内部人、做空与 13F 变化榜
- `GET /api/v1/stocks/{symbol}` — 个股深度档案（概况 + 1 年日线 + 财报 + 内部人 + 产业链）
- `GET /api/v1/tools/stress-test?symbol=NVDA` — 仓位压力测试与波动率分位计算
- `GET /api/v1/wire` & `CRUD /api/v1/alerts/rules` — AI 快讯流与告警规则管理

---

## 7. 推荐代码仓库目录结构

```text
carlin-dash/
├── docs/                           # 策划案、业务架构与技术架构文档
│   ├── 01-project-proposal.md
│   ├── 02-business-architecture.md
│   └── 03-technical-architecture.md
├── backend/                        # Python FastAPI + 采集调度引擎
│   ├── app/
│   │   ├── api/                    # FastAPI 路由层 (v1)
│   │   ├── core/                   # 配置、日志、时区工具、数据库会话
│   │   ├── models/                 # SQLAlchemy ORM 模型
│   │   ├── providers/              # 可插拔数据源 (yahoo.py, fred.py, sec.py, broker.py)
│   │   ├── services/               # 指标计算引擎 (sentiment.py, rotation.py, insider.py)
│   │   ├── jobs/                   # APScheduler 定时采集与归档任务
│   │   └── notifier/               # Webhook 告警推送 (feishu, telegram)
│   ├── alembic/                    # 数据库迁移脚本
│   └── pyproject.toml
├── frontend/                       # React + Vite + TypeScript 纯 SPA
│   ├── src/
│   │   ├── components/             # 通用 UI、图表封装、Cmd+K 搜索、时区/主题切换
│   │   ├── pages/                  # 7 大工作区 + StockDetailPage
│   │   ├── hooks/                  # TanStack Query 封装
│   │   ├── stores/                 # Zustand 全局偏好状态
│   │   └── lib/                    # 格式化工具 (红涨绿跌、多时区转换)
│   └── package.json
├── data/                           # 本地 SQLite 数据库与静态配置 (sectors.json, chain.json)
├── docker-compose.yml              # 一键启动配置
├── .env.example                    # 环境变量模板 (FRED_API_KEY, LLM_API_KEY, WEBHOOK_URL 等)
└── README.md
```

---

## 8. 部署与安全方案

1. **本地开发与自用（零费用）**：
   - 本机运行 `backend`（`uvicorn` + 内置 `APScheduler`）+ `frontend`（Vite 静态构建由 FastAPI 直接托管），浏览器访问 `http://localhost:8000` 并安装为本地 PWA 桌面应用。
2. **公网私有化部署（手机随时看盘）**：
   - 使用 `docker-compose up -d` 部署在任意 2C2G 云服务器（或家庭 NAS + Cloudflare Tunnel）。
   - **安全防护**：不自建复杂注册登录系统，直接在反向代理层挂载 **Cloudflare Access（邮箱 OTP / GitHub 登录）** 或 Nginx Basic Auth，既零开发成本又极其安全。
3. **数据备份**：
   - 每日凌晨通过 SQLite `.backup` 命令将 `carlin_dash.db` 压缩备份至本地目录或对象存储（如 Cloudflare R2 免费档），永久保留自己攒下的做空/13F/财报背离历史档案。
