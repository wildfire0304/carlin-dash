# PanicDash `/chain` 产业链全景 — 抓取存档

- 抓取日期：2026-12-16
- 来源：`https://panicdash.com/chain`（Next.js 服务端渲染 + 前端公开 JS 包内嵌 `JSON.parse('...')` 数据）
- 站点数据版本：taxonomy **v1.69.0**（生成于 2026-12-15）；龙头榜生成于 2026-12-16T04:38:02Z

## 关于会员墙

站点的付费限制只锁 **实时价 / 市值 / 毛利率 / 走势线**（这些是点开公司层时才去请求 `/api/market/quotes`、`/api/market/profile` 的实时接口）。
赛道、子赛道、公司归属（4018 条）、公司简介（中英）、TAM / 增速 / 毛利率数字与来源、AI 产业链 6 层 11 环节、光子学 8 段、供应链关系、龙头榜与变动记录，**全部在公开前端包里，不需要登录**。所以本次抓取没有用到 Chrome 里的登录态。

## 文件清单

| 文件 | 内容 | 规模 |
|---|---|---|
| `产业链全景.md` | 可读版全文（所有讲解、数字、来源、公司名单、关系） | 834 行 / 29 KB |
| `taxonomy.json` | 全量分类库：`meta`（口径、来源、验证规则）、`tracks`（15 赛道 53 子赛道）、`companies`（4018 条） | 2.9 MB |
| `companies.csv` | 上表扁平化，方便直接导入/对比 | 4018 行 / 2.1 MB |
| `chain_stages.json` | AI 产业链分层：6 层 → 11 个环节，每环节含 TAM / 增速 / 毛利率 / 来源 / 公司名单 / 中英讲解 | 13.7 KB |
| `track_meta.json` | 赛道展示元数据（短名、颜色、大白话）+ `segment_ref`（子赛道→产业链环节映射，21 条） | 9.8 KB |
| `photonics_chain.json` | 光子学价值链全景：8 段，结构同 `chain_stages` 的 segments | 11.5 KB |
| `supply_relations.json` | 供应链关系：71 家公司的 suppliers / customers / partners / competitors，每条带中文备注 | 27 KB |
| `leaders.json` | 14 个赛道龙头 + 53 个子赛道龙头（市值、第二名、成员数）+ 最近 40 条龙头变动 | 22.9 KB |

## 数据结构速查

### `taxonomy.json → companies[ticker]`

```json
{
  "ticker": "COHR",
  "nameEn": "Coherent",
  "nameZh": "Coherent相干",
  "nameLegal": "Coherent Corp. Common Stock",
  "exchange": "NYSE",
  "track": "optical-network",
  "sub": "optical-modules",
  "blurbZh": "做激光和光通信零件的，AI 数据中心之间传数据用的光模块，它家是主力之一。",
  "blurbEn": "...",
  "profile": true,
  "listed": true,
  "verifiedVia": ["exchange-directory", "sec-company-tickers"]
}
```

### `chain_stages.json → [stage]`

```json
{ "id": "upstream", "name_zh": "晶圆制造与设备", "plain_zh": "...",
  "segments": [ { "id": "foundry", "name_zh": "晶圆代工",
    "companies": ["TSM", "INTC"],
    "tam":    { "label_zh": "...", "value_zh": "$1,695 亿", "value_en": "$169.5B", "source": "TrendForce", "source_date": "2026-03" },
    "growth": { "kind": "yoy", "value": "+26.3%", "source": "TrendForce", "source_date": "2026-03" },
    "margin": { "label_zh": "...", "value": "59.5%–66.4%", "source": "台积电财报", "source_date": "2026-10" }
  } ] }
```

缺数字时对应字段为 `null`，原文口径是「查不到可靠来源的宁可留空」。

## 分布

15 赛道（含 `other-covered` 暂存筐 2962 家）：

| 赛道 | 家数 | | 赛道 | 家数 |
|---|---:|---|---|---:|
| 互联网平台与数字服务 `platform` | 254 | | 硬件与终端 `hardware` | 67 |
| 软件 `software` | 209 | | 机器人与自动化 `robotics` | 50 |
| 能源基建 `energy-infra` | 105 | | 电力与储能 `power-storage` | 47 |
| 半导体 `semiconductors` | 100 | | GPU 与 AI 算力 `ai-compute` | 31 |
| 光互连与网络 `optical-network` | 88 | | 量子与前沿 `frontier` | 30 |
| 云与数据中心 `cloud-datacenter` | 25 | | 电网升级 `grid` | 23 |
| 存储 `storage` | 14 | | 散热与液冷 `thermal` | 13 |

非 `other-covered` 共 **1056** 家；AI 产业链 6 层 11 环节；光子学 8 段。

## 与你当前项目的关系（顺手算的）

- 你的 `seed_sectors.json`（100）+ `ai_chain.json`（146）去重后 **165** 只，其中 **162** 只在这份 4018 库里；你的 3 只（`ANT` `CFLT` `PSTG`）不在。
- 这 162 只在 PanicDash 的分类里：`software` 30、`other-covered` 24、`semiconductors` 20、`energy-infra` 14、`ai-compute` 13、`platform` 13、`optical-network` 10、`cloud-datacenter` 9、`robotics` 8、`storage` 5、`power-storage` 4、`thermal` 3、`grid` 3、`hardware` 3、`frontier` 3。
- 页面静态口径文案（圆盘画法、读法、占比口径、数字纪律、免责声明等）已收进 `产业链全景.md` 第 7 节。
- 也就是说，它的 14 个正式赛道是 1056 家，比你 12 赛道 + 8 环节的 165 只大一个量级，可以直接拿来扩 `seed_sectors.json` / `ai_chain.json`。

## 数据质量提示

- 站点自己的 `track_meta.plain_zh` 有几条串了：`hardware`（硬件与终端）的讲解写成了「AI 服务器与整机」，`software` 写成了「云厂商把算力打包…」，`power-storage` 写成了「发电与供电」。原文如此，不是抓错。
- 赛道名 `半导体` 龙头榜是 **博通 AVGO**（2026-12-15 从台积电换手，差距 0.8%），`存储` 龙头是 **美光 MU**；龙头每 30 分钟复核，`leaders.json` 的 `generatedAt` 是本次抓取时刻。
- 4018 条里 `EA` 标记为 2026-08-04 私有化退市，`listed: false`，其余 4017 条 `listed: true`；有完整独立档案（`profile: true`）的只有 210 家。
