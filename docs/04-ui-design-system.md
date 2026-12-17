# Carlin-Dash UI 设计规范与双端适配架构

> 审美标杆：**Linear（克制精密） + Koyfin / TradingView（高密度专业数据） + 原生级移动端 PWA 体验**。  
> 适用范围：桌面端（Desktop）与移动端（Mobile / Tablet）双端一体化设计。

---

## 1. 设计理念与视觉基调

1. **Dark-First（暗色优先，兼顾精致亮色）**
   - 拒绝刺眼纯黑（`#000000`）与老气企业后台白底；采用深邃石墨分层底色，靠 **微弱亮度阶梯 + `1px` 发丝边框** 划分层次，而不是厚重投影。
2. **90% 中性灰阶 + 10% 高价值金融信号**
   - 色彩只在表达「涨跌方向、恐慌/贪婪区间、异动告警」时出现，避免页面花哨。
   - 涨跌配色支持一键切换：**中式红涨绿跌（默认）** / **美式绿涨红跌**，全部通过 CSS 变量驱动，切换零重绘延迟。
3. **工具优先，零废话排版**
   - 任何页面首屏直接呈现核心数据、图表或筛选表格；所有口径解释、公式说明统一收敛到标题旁的 `ⓘ` Popover（桌面端）或底部 Sheet（移动端）。

---

## 2. Design Tokens（色彩、字体与圆角规范）

### 2.1 色彩变量（CSS Custom Properties）

```css
/* Dark Theme (Default) */
:root[data-theme="dark"] {
  --bg-canvas: #0b0e14;          /* 页面底层画布 */
  --bg-surface: #111620;         /* 卡片/面板表层 */
  --bg-elevated: #171d2b;        /* 悬浮层/弹窗/表头 */
  --bg-hover: rgba(255, 255, 255, 0.04);

  --border-subtle: rgba(255, 255, 255, 0.06);
  --border-strong: rgba(255, 255, 255, 0.12);

  --text-primary: #f1f5f9;       /* 主标题与核心数字 */
  --text-secondary: #94a3b8;     /* 次要指标与表头 */
  --text-muted: #64748b;         /* 时间戳与口径备注 */

  --accent-brand: #3b82f6;       /* 品牌主强调色 (冷静电光蓝) */
  --accent-warn: #f59e0b;        /* 警戒/静默期/异动提示 */
}

/* Light Theme */
:root[data-theme="light"] {
  --bg-canvas: #f8fafc;
  --bg-surface: #ffffff;
  --bg-elevated: #f1f5f9;
  --bg-hover: rgba(15, 23, 42, 0.03);

  --border-subtle: rgba(15, 23, 42, 0.08);
  --border-strong: rgba(15, 23, 42, 0.16);

  --text-primary: #0f172a;
  --text-secondary: #475569;
  --text-muted: #94a3b8;

  --accent-brand: #2563eb;
  --accent-warn: #d97706;
}

/* 金融涨跌语义色（支持中/美习惯一键切换） */
:root[data-color-scheme="cn"] {
  --up: #f43f5e;                 /* 珊瑚红 */
  --up-bg: rgba(244, 63, 94, 0.12);
  --down: #10b981;               /* 翡翠绿 */
  --down-bg: rgba(16, 185, 129, 0.12);
}

:root[data-color-scheme="us"] {
  --up: #10b981;
  --up-bg: rgba(16, 185, 129, 0.12);
  --down: #f43f5e;
  --down-bg: rgba(244, 63, 94, 0.12);
}
```

### 2.2 字体与金融数字规范
- **无衬线正文字体**：`'Inter', 'Geist', 'PingFang SC', 'Noto Sans SC', sans-serif`
- **金融数字与股票代码字体**：`'JetBrains Mono', 'Geist Mono', ui-monospace, monospace`
- **全局数字对齐铁律**：所有价格、涨跌幅、百分比、成交量、表内数字必须携带 `font-variant-numeric: tabular-nums;`（Tailwind `tabular-nums`），确保实时刷新时字符宽度绝对恒定、小数点不抖动。
- **字号阶梯**：核心 KPI 大字 `28px–32px (font-semibold)`｜卡片标题 `15px–16px`｜表格与正文 `13px–14px`｜辅助标签 `11px–12px`。

---

## 3. UI 组件与图表技术选型

| 类别 | 选型 | 定制要点 |
| :--- | :--- | :--- |
| **基础组件** | **Tailwind CSS v4 + shadcn/ui (Radix UI)** | 源码级定制极细边框、圆角（卡片 `12px`、按钮/徽章 `8px`）、高质感 Tooltip/Popover |
| **双端抽屉** | **Radix Sheet（桌面右侧）+ `vaul` Drawer（移动底部）** | 封装统一 `<ResponsiveDrawer>`：桌面端右侧滑出 `480px`，移动端自动变为底部可手势下拉关闭的原生风格 Sheet |
| **快捷命令面板** | **`cmdk`** | 桌面端 `Cmd+K` / 移动端顶部放大镜按钮触发，毫秒级直达任意美股代码、板块或切换主题/配色 |
| **高性能表格** | **TanStack Table v8 + TanStack Virtual** | 600 行筛选器虚拟滚动无卡顿，支持固定首列、排序、表内迷你进度条与热力背景 |
| **热力图引擎** | **`d3-hierarchy` (~4KB) + 纯 React DOM 渲染** | 放弃笨重的 ECharts：4KB 算 Squarified Treemap 坐标，原生 DOM 渲染保证 Retina 字体锐利、圆角细腻、Hover 浮层可控、明暗与红绿配色零延迟切换 |
| **迷你走势图** | **手写轻量 SVG `<Sparkline>`** | 表格与卡片内嵌带渐变的 30 日折线，零第三方依赖，列表渲染极度丝滑 |
| **专业 K 线图** | **手写 SVG 蜡烛图（已落地）** | 原计划 `lightweight-charts`（~45KB）已弃用：Canvas 渲染非 Retina 屏字体发虚、红绿配色切换需整图重建。改为纯 SVG 渲染 1Y 日线 + 成交量 + EMA20/MA50/MA200 + 计划线 + 十字光标，直接复用设计 token，主题/配色切换零延迟（与热力图弃 ECharts 同理） |
| **时区与命令面板** | **自定义浮层菜单 + 内置 `⌘K` 快捷面板** | 拒绝浏览器丑陋的原生 `<select>` 下拉框；顶栏右侧配自定义时区浮层 + 明暗主题切换按钮，去掉底部冗余免责底栏 |
| **品牌标识** | **定制 SVG Favicon + 双端常驻 `<BrandLogo>`** | 桌面端常驻侧栏顶部（折叠保留图标），移动端常驻顶栏左上角，保持强品牌识别 |
| **克制微动效** | **Motion（原 Framer Motion）** | 仅用于 Tab 滑动指示条（`layoutId`）、抽屉过渡、价格跳动时的极淡 `300ms` 背景闪烁（Tick Flash） |
| **图标体系** | **Lucide React（统一 `strokeWidth={1.5}`）** | 线条纤细克制，与 `1px` 边框语言保持高度一致 |

---

## 4. 双端响应式适配架构（Desktop + Mobile）

美股核心交易时段位于北京时间夜间（21:30–04:00），**手机端睡前/通勤看盘是超高频场景**。系统从布局、导航、表格、图表、交互 5 个层面做原生级双端适配，绝非简单的“桌面页面硬缩放到手机屏”。

### 4.1 响应式断点策略（PC-First）
- **Desktop（主战场）**：`>= 1024px`（左侧可折叠分组侧边栏 + 顶部迷你 Ticker 条 + 多列仪表盘 + 右侧速览抽屉 + `Cmd+K` 键盘流）
- **Mobile / Tablet（轻量自适应伴侣）**：`< 1024px`（取消底部 App Tab Bar，保留更多纵向数据视野；左上角汉堡按钮滑出与 PC 完全一致的左侧分组导航抽屉）

### 4.2 导航形态双端切换

```text
[Desktop >= 1024px · 主战场]
┌──────┬───────────────────────────────────────────────┐
│ 分组 │ 当前模块标题        [SPX|NDX|SOX|VIX] [时区]   │
│ 侧边 ├───────────────────────────────────────────────┤
│ 栏   │                                               │
│ ⌘K   │              高密度多列主工作区                │
│ 8项  │          (点击标的 -> 右侧滑出速览抽屉)        │
└──────┴───────────────────────────────────────────────┘

[Mobile / Tablet < 1024px · 统一抽屉]
┌───────────────────────────┐
│ ☰ 当前模块标题      🔍    │  <- 点击 ☰ 左侧滑出与 PC 一致的完整目录抽屉
├───────────────────────────┤
│                           │
│   单列紧凑金融卡片 / 图表  │  <- 无底部栏遮挡，纵向视野最大化
│  (点击标的 -> 底部 Sheet)  │
│                           │
└───────────────────────────┘
```

- **PC 与移动端目录 100% 一致**：所有模块按「市场与结构 / 事件与筹码 / 研究工具 / 系统管理」四组清晰收纳，移动端不再强行阉割成底部 5 Tab，零学习成本。

### 4.3 高密度表格的移动端降维策略（核心痛点解决）
金融界面在手机上最丑的体验就是“12 列大表格横向疯狂左右拖”。本项目按表格性质采用**两种自适应方案**：

1. **盯盘与列表类（自选、板块成分股、内部人交易、做空排行）→ 桌面表格 / 移动紧凑卡片双视图**：
   - **Desktop**：完整多列 `TanStack Table`。
   - **Mobile**：自动切换为统一语法的金融卡片行（`cells.tsx` 的共享 `MobileStockCard`，点位与选股 `/tools` 与自选 `/watchlist` 共用同一张卡，不再各自排版）——
     - 头部：左侧代码（等宽粗体）+ 页面专属徽章（自选分组/静默期）+ 信号标签 + 量能比胶囊，副行 `细分赛道 · 市值`（自选追加 `· 财报 MM/DD`）；右侧 17px 现价（延伸时段小标签/黄底 `C` 回退）+ 圆角涨跌胶囊 + 延伸时段 `昨收` 小字；
     - 图表行：2 列等宽 —— 30 日迷你 SVG Sparkline（含 `30日 ±x.xx%`）+ 52W 区间滑轨（左端 `低`、右端 `高` 贴齐滑轨两端，圆点 = 现价位置，距高回撤作为滑块浮标悬在圆点正上方、靠近两端自动左/右对齐防溢出）；
     - 可选均线带：`/tools` 展示 `MA50 / MA200` 双格点位与偏离，`/watchlist` 不展示以保持更短卡高；
     - 底部：`RS / E20 / ADX / RSI` 四步指标 4 列等宽胶囊（与桌面端同一套 `SignalQuad`）。
2. **多维对比类（股票筛选器、个股年度/季度三大财务报表）→ 锁定首列横向滑动**：
   - Mobile 下首列（股票代码或财务科目）设为 `sticky left-0` 并带极淡右侧阴影分隔，右侧数值列支持丝滑横向惯性滚动，并在右边缘提示可继续滑动。

### 4.4 热力图双视角交互与券商 4+4 色板规范（已落地）
- **双视角差异化下钻设计**：
  1. **「AI 产业链全景 (8×43)」**：顶部 8 个一级板块卡片**按总市值从大到小排序**（展示板块总市值与细分赛道数）；热力图直接展示各环节 **Top 8 龙头个股块 + `+N 展开`**，点击环节下钻展开其下属二级细分赛道，再点细分赛道聚焦全部个股。
  2. **「12 核心主题赛道 (533 股)」**：采用 **2 级大块下钻**——第一层直接将 12 个主题渲染为 12 个宽敞大热力块（展示赛道名 + 均涨跌 + 股数 + 前 3 大龙头），彻底避免 500+ 股挤成窄条；点击任意主题大块，立刻下钻展开该主题全部成分股的个股级热力图。
- **4 维度着色 × 3 权重模式**：
  - 着色维度：`今日涨跌` ｜ `近 1 周` ｜ `近 1 月` ｜ `52W 回撤`；**非常规时段**额外提供 `涨跌`（当前延伸时段涨跌，按成分股 `ext_change_pct` 等权均值着色，无延伸成交的个股块置灰显示 `—`），且非常规时段默认仍展示上一常规时段收盘涨跌，仅动态将标签改为 `昨收涨跌`（见 4.7）
  - 面积权重：`视觉平衡（√市值，默认）` ｜ `真实市值` ｜ `等权`
- **标准券商 4+4 实色色板（富途 / Finviz 风格）**：
  - **去掉发黑两端与灰色中块**，任何微涨/微跌都能立刻辨别方向，且幅度越大颜色越深浓：
    - 红（中式涨 / 美式跌）：`<=0.8%` `#fca5a5`（深红字）→ `<=2%` `#f07178` → `<=4%` `#e53935` → `>4%` `#c62828`（白字）
    - 绿（中式跌 / 美式涨）：`<=0.8%` `#86efac`（深绿字）→ `<=2%` `#52b788` → `<=4%` `#2d936c` → `>4%` `#1b7a52`（白字）
    - 针对 `近 1 月`（×2.5）和 `52W 回撤`（×5）自动按比例缩放阈值区间。
- **触控热区**：移动端所有按钮、星标、筛选项最小点击区域不低于 `40px × 40px`。
- **下方分栏布局（轮动热度榜 + 成分股明细）**：左侧「12 赛道资金轮动热度榜」收为窄侧栏（`≥1280px` 固定 `320px`，`≥1536px` 固定 `380px`），右侧成分股明细表占满剩余宽度（1440px 下约 `832px`），避免 9 列高密度表格被挤压；`<1280px` 时两卡上下堆叠，明细表独占整行宽度，不再出现横向滚动。

### 4.5 我的自选（`/watchlist`）克制降噪与决策流规范（已落地）
- **信息层级克制**：
  - 顶部单行 3 列 KPI 条（自选标的数、当前分组今日均涨跌、站上 EMA20 / MA50），紧接「站内提醒」预警条（临近财报/静默期/触达个人目标价或止损价，**默认折叠为单行标题 + 数量 + 箭头**，点击展开/收起，`aria-expanded` 同步）与可折叠「指标说明」条（展开即见 `RS → E20 → ADX → RSI` 阈值与色标图例）。
  - 筛选工具栏严格收敛为 4 枚场景胶囊（`全部` / `趋势走强` / `深跌 / 破位` / `财报 / 静默`），桌面端通过点击表头直接排序，消灭冗余双排按钮墙。
- **语义健康微徽章 + 拉宽 30 日走势**：
  - `RS / E20 / ADX / RSI` 按决策流顺序排布，每个数值统一佩戴语义微徽章（健康绿 / 过热琥珀 / 转弱红 / 中性灰），一眼扫描强弱与节奏。
  - 桌面表格的 `52W 区间 / 回撤` 单元格同样复用共享 `Range52Cell`（左端 52W 低、右端 52W 高，圆点上方浮标 = 距高回撤），与点位与选股完全一致。
  - 移动端卡片复用与点位与选股一致的 `MobileStockCard` 语法：头部（分组/信号/量能 + 现价/涨跌/昨收）→ 30 日 `<Sparkline>` + 52W 区间滑轨（与桌面端同一控件：左端 52W 低、右端 52W 高，圆点上方浮标 = 距高回撤）→ 4 列等宽 `RS / E20 / ADX / RSI` 胶囊；桌面端表内 Sparkline 同步加宽至 `112px`（使用 `preserveAspectRatio="none"` + `vectorEffect="non-scaling-stroke"` 保持线条锐利不变形）。
- **右侧 `StockDetailDrawer`**：点击任意标的滑出，集中展示盘前/盘后价、四步指标体检卡片、52W 与均线结构、估值快照（`Fwd/TTM PE` + 分析师目标价）、个人交易计划（分组 / 目标买入价 / 止损价 / 备注，本地持久化）以及 `Yahoo Finance` / `SEC EDGAR` 直达外链。

### 4.6 移动端 PWA 原生级体验
- **顶栏与页面级横向稳定（iOS）**：移动端顶栏使用实色画布底（`.app-header`，`<1024px` 关闭毛玻璃，避免 `backdrop-filter` 叠加氛围光晕发灰），桌面端保留玻璃质感；`html, body` 统一 `overflow-x: clip` 防止页面级左右橡皮筋拖动；`/sectors` 吸顶视角栏改用与主容器一致的 `-mx-3 px-3` 负边距并对齐 `top-[calc(3rem_+_env(safe-area-inset-top))]`，移动端实色不模糊，杜绝横向溢出与标题栏错位。
- 配置完整的 `manifest.webmanifest`（`display: "standalone"`、深色启动屏 `#0B0E14`、适配 iOS/Android 的 192/512/maskable 图标）与 `meta name="theme-color"` 动态跟随深浅主题。
- **保守 Service Worker 策略**：仅缓存 Vite 构建出的哈希静态资源与图标；**严格放行所有 `/api/*` 请求不缓存**，杜绝手机端看到过期假行情。
- 好友通过 Safari / Chrome「添加到主屏幕」后，无浏览器地址栏干扰，打开即近似原生 App。

**已落地实现（`frontend/public/sw.js` + `frontend/src/shared/lib/pwa.ts`）**：
- **图标**：`public/icons/` 下 `icon-192.png`、`icon-512.png`（`purpose: any`，圆角透明底）、`icon-maskable-512.png`（满版品牌蓝 + 0.86 缩放安全区图形）、`apple-touch-icon.png`（180，无透明通道）；`index.html` 补齐 `apple-touch-icon`、`apple-mobile-web-app-title`、`mobile-web-app-capable`，`theme-color` 与启动屏背景统一为 `#090b10`。
- **Manifest**：`id / scope / start_url` 均为 `/`，`display: standalone`，4 个快捷方式（市场总览 `/`、点位与选股 `/tools`、实时快讯 `/wire`、日历与归档 `/calendar`）。
- **Service Worker（仅生产构建注册，Vite dev 不注册）**：
  - `install` 预缓存应用外壳（`/`、`/index.html`、manifest、图标）与构建期注入的哈希 JS/CSS —— `vite.config.ts` 的 `pwaPrecacheAssets` 插件把 `__PRECACHE_ASSETS__` 替换为 `/assets/*` 列表，首次访问即可离线启动。
  - 导航请求 network-first，失败回退缓存的 `/index.html`；同源静态资源与 Google Fonts 走 stale-while-revalidate（先查运行时缓存，再查外壳缓存）。
  - `/api/*`、`/davi/*`、`/sw.js` 以及非 GET / Range 请求完全放行，不缓存。
  - **静默更新（无任何 UI 提示）**：`pwa.ts` 监听 `updatefound → installed`，发现等待中的新 worker 后直接 `SKIP_WAITING` 让其接管（不弹提示、不中途整页刷新；当前标签页继续运行旧包，下次启动/导航即命中新壳）；App 回到前台且距上次检查超过 30 分钟时自动 `registration.update()`。
- **安全区**：`index.html` 保留 `viewport-fit=cover` + `black-translucent`；`AppShell` 顶栏 / 抽屉与 `AuthGatePage` 顶栏 / 底部 tape 均按 `env(safe-area-inset-top/bottom)` 扩展，独立窗口下内容不被状态栏与 Home 指示条遮挡（`lg:` 断点下桌面端不受影响）。
- **HTTPS 与缓存策略（已上线）**：生产入口为 `https://d3f65tk4pdtgo6.cloudfront.net`（CloudFront → Lightsail 源站），Service Worker 与主屏安装已具备 HTTPS 前提。后端 `main.py` 的 `add_static_cache_headers` 中间件统一输出静态缓存策略：`/assets/*` → `public, max-age=31536000, immutable`；`/sw.js`、`/manifest.webmanifest` 与所有 HTML（含 SPA 回退路由）→ `no-cache`；`/brand/*`、`/icons/*`、`/og-image.png` → `public, max-age=86400`；`/api/*`、`/davi/*` 不改写。即使日后在 CloudFront 打开缓存，也不会钉住旧外壳或旧 Worker。

### 4.7 美股分时段行情展示与排序规范（已落地）

> 唯一解析入口：`frontend/src/shared/lib/format.ts` 的 `resolveQuoteSession(quote, session)`、`sessionChangeSortValue(quote, session)`、`compareNullableNumbers(...)`；实时时段由 `useUsMarketSession()`（每 30s + `visibilitychange` 刷新）驱动，跨过时段边界时表格列自动切换。共享单元格 `PriceCell` / `SessionChangeCell` / `PrevCloseCell` / `ClosePriceFallback` / `ExtSessionTag` 位于 `frontend/src/features/tools/cells.tsx`。

- **时段基准（美东时间 ET）**：盘前 `04:00–09:30`、盘中 `09:30–16:00`、盘后 `16:00–20:00`、夜盘（Blue Ocean ATS overnight）`20:00–次日 04:00`（周日晚 20:00 开盘，周五晚至周日晚休市；周末/节假日展示回退为盘后列 + 黄底 `C{昨收}`）。顶栏时段轨 `MarketSessionBar` 与行情表时段判定同源，夜盘显示「夜盘 · 距夜盘结束 …」。
- **延伸报价有效条件**：仅当 `ext_session` 与当前 ET 时段匹配且 `ext_price != null` 时视为有效延伸成交；**后端按 `quote_date`（延伸成交发生的美东交易日）校验并过滤上一交易日/跨时段的旧缓存**（如 12/11 的盘后报价绝不会出现在 12/16 夜盘）。夜盘（`overnight`）成交由 CNBC 行情源提供并以「夜盘」标签展示；对夜盘无成交的标的回退当日盘后（`post`）报价，同样以「夜盘」标签展示。
- **核心三表（点位与选股 / 自选监控 / 赛道成分股明细）**：
  - 常规时段（盘中）：`现价` + `今日涨跌`，不展示 `收盘` 列。
  - 延伸时段（盘前/盘后/夜盘）：`现价`（延伸价 + 小号 `盘前/盘后/夜盘` 标签；无有效延伸成交时显示黄底 `C{昨收}`，统一走 `--accent-warn` / `--accent-warn-soft`）+ `涨跌`（表头不带时段前缀，时段由 `现价` 后的小标签标明；无成交显示 `—`，可排序）+ `收盘`（表头顺序 `收盘 ⓘ ↑↓`：说明图标为中性色 ⓘ（`text-current` 与表头文字同为 `--text-muted`，悬停/聚焦提亮至 `--text-primary`，线宽 `1.5`；品牌蓝仅保留给激活排序箭头与主操作，避免次级提示抢视觉权重），悬停/聚焦时在图标上方展示深色气泡 + 小箭头提示「最后一个交易日的收盘价与涨跌幅，供复盘参考；盘中不展示。」，Portal 渲染避免被表格滚动容器裁切；排序箭头在最右侧；双行紧凑展示：收盘价 + 其常规涨跌幅，可按该涨跌幅排序；盘中不展示该列）。
  - 排序：默认按当前时段涨跌（或页面默认维度）；支持一键在 `当前时段涨跌` 与 `收盘` 间切换；延伸涨跌排序时 `null` / `—` 行无论升序降序恒沉底（`compareNullableNumbers`）。
- **个股详情页头部（`/stock/:symbol`）**：常规时段大号现价 + `±x.xx% 今日`；延伸时段有成交 → 大号延伸价 + `±x.xx% 盘前/盘后/夜盘` + 副行 `昨收 xx (±x.xx%)`；无成交 → 黄底 `C{昨收}` + `— 盘前/盘后/夜盘暂无成交` + 副行 `昨收 …`。
- **热力图（`SectorTreemap`）**：延伸时段不强制切换维度，默认仍按上一常规收盘涨跌着色但标签动态变为 `昨收涨跌`；仅延伸时段追加 `涨跌` 选项；无延伸成交的个股块置灰显示 `—`。
- **金额单位（全站约定）**：所有标的均为美股 / 美元计价，**界面一律省略 `$` 前缀**（价格、52W 低/高、市值 `T/B/M`、EPS、目标价、交易计划买点/止损与提醒文案、日历/日历订阅描述等均只显示数字 + 单位后缀）；`$NVDA` 形式的 cashtag 仅用于社媒/快讯里的股票标签，不属于货币单位。
- **边界与一致性**：涨跌色一律走 `--up/--down`（随 `colorScheme` 红涨绿跌 / 绿涨红跌切换），黄底 `Cxx.xx` 一律走 `--accent-warn`；移动端卡片视图同规则（主价展示当前时段或黄底 `Cxx.xx`，副行保留 `昨收 xx (±x.xx%)`）；顶栏指数（SPX/NDX/RUI/VIX）保持期货代理不变，总览小卡不变。

---

## 5. 全站统一 UI 原语与强制收口规范（已落地）

> 所有页面及后续新功能开发必须遵守以下单一事实源，禁止在业务组件中散装手写 `sky-*`、`blue-*`、`shadow-sm` 或未定义的 shadcn 类名（`bg-card` / `bg-primary` / `border-border`）。

### 5.1 唯一语义色板（`frontend/src/styles/tokens.css`）
- **表面与边框（扁平无阴影投研终端风）**：`--bg-canvas`、`--bg-surface`、`--bg-elevated`、`--bg-hover`、`--border-subtle`、`--border-strong`。普通卡片严禁使用 `shadow-sm`，仅弹窗/抽屉/下拉浮层使用 `shadow-xl` / `shadow-2xl`。
- **主主题色（唯一品牌蓝）**：`--accent-brand`、`--accent-brand-soft`、`--accent-brand-border`。用于主按钮、单选胶囊选中态、链接与核心强调。
- **次主题色（辅助/宏观事件）**：`--accent-secondary`、`--accent-secondary-soft`、`--accent-secondary-border`。
- **自选 / 提示色**：`--accent-warn`、`--accent-warn-soft`、`--accent-warn-border`（全站唯一代表「我的自选」高亮与警示）。
- **行情涨跌色 vs 系统状态色解耦**：
  - 行情涨跌/多空/超预期/背离一律走 `--up` / `--up-bg` 与 `--down` / `--down-bg`（随「红涨绿跌 / 绿涨红跌」自动切换）。
  - 系统连通/推送成功失败/休市提示等非行情状态一律走 `--status-ok` / `--status-danger`。

### 5.2 共享基础原语（`frontend/src/shared/ui/index.tsx`）
- `SurfaceCard`：统一 `rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]`。
- `Button`：`variant="primary" | "secondary" | "ghost"` × `size="sm" (h-7)` / `md (h-8)`，统一 `rounded-lg text-xs`。
- `SegmentedTabs`：全站唯一分段 Tab 切换器（扁平槽 + 1px 描边白/暗底块，`h-7` / `h-8`）。
- `FilterPill`：统一 `h-7 px-2.5 text-xs rounded-lg`；`mode="single"` 选中态为实心 `--accent-brand` 白字，`mode="multi"` 选中态为 `--accent-brand-soft` + 边框。
- `Badge`：严格按 `neutral | brand | secondary | warn | up | down | ok | danger` 八类语义渲染。
- `SearchInput`：统一 `h-8 rounded-lg text-xs` + 放大镜与一键清空。

### 5.3 页面顶栏与数字规范
- **高屏效无重复 `h1`**：一级页面名称由顶栏 `AppShell` 统一呈现，主内容区首行直接进入紧凑工具条（Tab / 周期导航 / 刷新同步），不再重复堆砌大号 `<h1>`；二级页 `/stock/:symbol` 顶栏直接显示 `个股详情 · {SYMBOL}`。
- **等宽对齐数字**：所有价格、涨跌幅、计数、日期优先使用 `.font-num`（`tabular-nums`）。

---

## 9. Ambient Glass Terminal（视觉增强层，纯 UI）

在不改动任何既有 token / 组件 API 的前提下叠加的一层「氛围玻璃」视觉语言：

- **氛围极光（Ambient Mesh Glow）**：`AmbientBackground` 根据缓存的总览 + 实时基准（SPX/NDX 涨跌、VIX 变动、四因子情绪）推导 `bullish / bearish / neutral`，只改写 `--ambient-1/2/3` 与 `--ambient-opacity`，颜色全部来自 `tokens.css`，亮/暗主题各自读取。
- **光标微光卡片**：`SpotlightCard`（`shared/components`）通过 `--mx/--my` 驱动 `::before` 径向渐变描边，`spotlight-card` 负责 1px 微浮起与 `--shadow-float`；只做视觉包裹，布局类仍由调用方传入。
- **机械滚动数字**：`RollingNumber` 把字符串中的数字拆成 0-9 纵向列，用 `translateY` 过渡实现里程表滚动；非数字字符（¥ $ , . % + -）静态渲染。已用于顶栏指数、总览指标卡、情绪分数、VIX。
- **美股时段轨**：`MarketSessionRail`（顶栏底部 2px 进度轨 + 呼吸光点）与 `MarketSessionPill`（页面头部胶囊），按美东时间计算盘前 / 盘中 / 盘后 / 夜盘 / 休市及距时段结束或开盘时间（夜盘 20:00–04:00 ET，使用 `--session-overnight`）。
- **滑动胶囊 Tab**：`SegmentedTabs` 保持原有 props 不变，内部用 `ResizeObserver + translate3d` 让高亮块在选项间滑动。
- **沉浸式登录门户**：`AuthGatePage` 使用独立暗色舞台（坐标网格 + 漂移 K 线 + 极光球 + 毛玻璃卡片 + 光标微光），登录/注册逻辑与字段完全不变。
- 所有动效均在 `@media (prefers-reduced-motion: reduce)` 下关闭；新增样式只追加在 `tokens.css` / `index.css` 末尾。

---

## 10. 品牌视觉资产（Brand Assets，已落地）

全站品牌已统一为一套视觉：扁平「圆角方框 + 青色突破箭头」图形 + 全大写 `CARLIN DASH / EQUITY TERMINAL` 字标。

- **图形标志（Glyph）**：`#1C53D9` 圆角方框 + `#01AEFD` 折线箭头。源图为 1920×1920 白底位图，量化为三色后经 vtracer 描摹为 12 KB 矢量（4 条 path）。
  - `favicon.svg`：白底圆角磁贴（rx=22.5%）+ 86% 缩放图形，同时作为浏览器 favicon 与界面内 `BrandLogo`。
  - `brand/carlin-glyph.svg`（1202×1202，透明底，仅路径）：登录页巨型背景水印。
  - `icons/`：`favicon-32.png`、`icon-192.png`、`icon-512.png`（圆角磁贴版）；`icon-maskable-512.png`（满版白底 + 55% 图形，落在 80% 安全圆内）；`apple-touch-icon.png`（满版白底 + 70% 图形）。
- **字标（Wordmark）**：`brand/carlin-wordmark.png`（1629×336，透明底）。从高分辨率白底字标素材以 `B − R` 色度分离（内部 `B−R ≥ 88`、白底 `≤ 7`）映射 alpha 并对边缘按白底反混合去白边提取；用于登录页 Hero（左对齐 + 蓝色柔光 `drop-shadow`）与 OG 分享图。3D 光泽渐变不适合描摹 SVG（vtracer 会色带化且体积 115–420 KB），因此保留透明 PNG。
- **资产清单（`frontend/public/`）**：`favicon.svg`、`brand/carlin-glyph.svg`、`brand/carlin-wordmark.png`、`icons/favicon-32.png`、`icons/icon-192.png`、`icons/icon-512.png`、`icons/icon-maskable-512.png`、`icons/apple-touch-icon.png`、`og-image.png`。旧版 3D 飘带图形（`carlin-mark.png`、`carlin-lockup.png`）已从界面与仓库移除。
- **接入点**：`BrandLogo` 直接渲染 `/favicon.svg`（1:1，`size` 即宽高）—— 侧边栏 / 抽屉 / 移动端顶栏 / 登录顶栏与品牌行；`AuthGatePage` 背景水印使用 `carlin-glyph.svg`，Hero 使用 `carlin-wordmark.png`；`index.html`（`favicon.svg` + PNG 回退 + OG/Twitter meta）、`manifest.webmanifest` 图标、`sw.js` 预缓存（`carlin-glyph.svg`、`carlin-wordmark.png`、`favicon.svg`、`favicon-32.png` 等，v4）。
- **约束**：不得对标志做换色、描边或变形拉伸；`BrandLogo` 固定引用 `favicon.svg`，保证浏览器标签页、主屏图标与界面内标志是同一图形。
