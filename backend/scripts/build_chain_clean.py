"""Build cleaned, terminal-grade chain dataset (data/chain_clean.json).

Merges Carlin-Dash's canonical 8x43 AI chain taxonomy with curated TAM/CAGR
benchmarks, 8-segment photonics deep-dive chain, 14 formal tech/energy tracks,
and 71-company supply-chain relation graph from data/panicdash_chain/.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

from pymongo import MongoClient

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data"
PD_DIR = DATA_DIR / "panicdash_chain"
OUT_PATH = DATA_DIR / "chain_clean.json"

# Institutional-grade Chinese copy replacing colloquial descriptions
STAGE_SUMMARY_CN: dict[str, str] = {
    "energy_power": (
        "AI 数据中心集群扩建的基础能源约束环节，覆盖核电、铀燃料、输配电电网、"
        "储能与燃气/绿电供应，直接决定机房供电交付周期。"
    ),
    "compute_hardware": (
        "AI 算力供给的核心半导体底座，涵盖先进晶圆代工、光刻与刻蚀设备、GPU/ASIC "
        "计算芯片及 HBM 高带宽存储，具备高技术壁垒与强资本开支弹性。"
    ),
    "datacenter_networking": (
        "将单卡算力聚合为万卡级集群的物理基础设施层，覆盖 AI 服务器整机、高速交换网络、"
        "800G/1.6T 光互连、液冷热管理与数据中心 REIT。"
    ),
    "cloud_infrastructure": (
        "AI 资本开支的核心买方与算力商业化枢纽，由超大规模云厂商与专业 GPU 算力云构成，"
        "向上游传导 CapEx 订单，向下游输出标准化算力服务。"
    ),
    "data_models": (
        "大模型训练与推理的数据底座及工程化工具层，涵盖基础模型、向量与湖仓数据平台、"
        "可观测性运维与企业级数据标注治理。"
    ),
    "ai_software_agents": (
        "将底层模型能力转化为企业生产力的软件层，聚焦 AI Agent 协同、业务工作流自动化、"
        "云原生网络安全与数据情报分析。"
    ),
    "ai_applications": (
        "面向终端消费与垂直行业的商业变现层，覆盖数字广告推荐、智能终端生态、"
        "AI 医疗与基因测序、药物研发及金融科技。"
    ),
    "robotics_physical_ai": (
        "AI 向物理世界延伸的具身智能与自动化环节，包括人形机器人与自动驾驶、"
        "工业及医疗机器人、机器视觉传感与商业航天。"
    ),
}

# Map Carlin-Dash subsector key -> PanicDash chain_stages segment id for TAM/CAGR benchmarks
SUBSECTOR_BENCHMARK_MAP: dict[str, str] = {
    "foundry": "foundry",
    "semi_equipment": "equipment",
    "gpu_accelerator": "compute",
    "asic_custom": "compute",
    "hbm_memory": "memory",
    "dram_nand": "memory",
    "optical_cpo": "modules",
    "switch_interconnect": "networking",
    "ai_servers": "servers",
    "liquid_cooling_power": "powercool",
    "hyperscaler": "hyperscale",
}

PHOTONICS_SUMMARY_CN: dict[str, str] = {
    "laser-chips": (
        "光通信上游核心芯片环节，基于磷化铟（InP）外延片制造 EML 调制激光器与大功率 CW 光源。"
        "晶圆扩产周期长达 1–2 年、行业集中度高，是高速光模块放量的核心产能瓶颈。"
    ),
    "components": (
        "负责光束整形、波分复用与链路校验的无源及测试环节，涵盖光学滤光片、隔离器、"
        "精密薄膜镀层与高速光通信测试仪表，技术壁垒集中于精密光学工艺。"
    ),
    "dsp": (
        "光模块内部单价最高的电芯片环节，包含 PAM4 DSP 数字信号处理芯片、激光驱动器（Driver）"
        "与跨阻放大器（TIA），承担高速信号整形、纠错与光电转换放大，随传输速率翻倍迭代。"
    ),
    "modules": (
        "光通信产业链产值最大、对云厂商 CapEx 最敏感的封装出货环节，将光芯片、电芯片与器件"
        "集成为 800G/1.6T 可插拔光模块，涵盖品牌自产与 Fabrinet 等专业代工模式。"
    ),
    "silicon-photonics": (
        "利用 CMOS 硅晶圆工艺将分立光路集成化制造的技术路线，显著降低高速光引擎的单位成本、"
        "封装体积与功耗，正加速渗透 800G 及以上速率的数据中心光模块市场。"
    ),
    "cpo": (
        "共封装光学（Co-Packaged Optics）架构，将光引擎与交换芯片或 AI 加速卡近距合封，"
        "大幅缩短电信号路径以降低超高带宽下的系统功耗，预计 2026–2027 年进入规模商用导入期。"
    ),
    "fiber": (
        "数据中心内部及跨机房互联的物理传输介质与连接件，涵盖多模/单模光纤光缆、"
        "高密度光连接器及高速铜缆互联方案，需求随数据中心布线密度稳步扩张。"
    ),
    "transport": (
        "光通信下游整机与系统集成层，包括机房内部高速以太网交换机与跨城/跨海相干光传输设备（DCI），"
        "商业模式兼具硬件交付与网络操作系统软件粘性，毛利结构相对稳健。"
    ),
}

TRACK_META_CN: dict[str, dict[str, str]] = {
    "semiconductors": {
        "name_cn": "半导体",
        "summary_cn": "覆盖芯片设计、晶圆代工、制造设备、材料、封测及 EDA/IP 全链条，是算力与电子产业的底层供给核心。",
    },
    "storage": {
        "name_cn": "存储",
        "summary_cn": "涵盖 DRAM/HBM、NAND 闪存、企业级 SSD、机械硬盘及数据保护系统，受益于 AI 训练与推理的数据吞吐扩张。",
    },
    "ai-compute": {
        "name_cn": "GPU 与 AI 算力",
        "summary_cn": "聚焦 GPU/AI 加速器、AI 服务器整机及专业算力云托管，直接承接大模型训练与推理资本开支。",
    },
    "optical-network": {
        "name_cn": "光互连与网络",
        "summary_cn": "覆盖高速光模块、数据中心交换机、光纤光缆及电信传输设施，决定万卡集群的互联带宽上限。",
    },
    "software": {
        "name_cn": "软件与 AI 平台",
        "summary_cn": "涵盖企业级 SaaS、网络安全、数据与 AI 平台、开发运维工具及垂直行业应用软件，具备高毛利与订阅制特征。",
    },
    "hardware": {
        "name_cn": "硬件与终端",
        "summary_cn": "包括消费电子、PC 外设、物联网智能硬件与电动汽车，承担端侧 AI 落地与交互入口角色。",
    },
    "cloud-datacenter": {
        "name_cn": "云与数据中心",
        "summary_cn": "由超大规模公有云平台与数据中心 REIT/运营商组成，是全球 AI 基础设施投资的核心出资方。",
    },
    "power-storage": {
        "name_cn": "电力与储能",
        "summary_cn": "涵盖电池储能、光伏、电源管理电力电子与充电设施，支撑新能源消纳与数据中心稳定供电。",
    },
    "thermal": {
        "name_cn": "散热与液冷",
        "summary_cn": "覆盖机柜液冷系统、热管理组件与精密温控空调，随单机柜功率密度提升成为数据中心关键增量。",
    },
    "grid": {
        "name_cn": "电网升级",
        "summary_cn": "聚焦输配电设备、变压器、电力工程总包及智能计量，受益于 AI 负荷增长驱动的北美电网扩容周期。",
    },
    "energy-infra": {
        "name_cn": "能源基建",
        "summary_cn": "覆盖核电与先进核能、氢能燃料电池及独立发电商，为高耗能算力中心提供基荷电力保障。",
    },
    "robotics": {
        "name_cn": "机器人与自动化",
        "summary_cn": "涵盖工业自动化控制、医疗/人形/仓储机器人、无人机与机器视觉传感，推动物理 AI 产业化。",
    },
    "frontier": {
        "name_cn": "量子与前沿科技",
        "summary_cn": "聚焦量子计算与商业航天卫星通信等前沿技术赛道，处于早期技术验证与商业化探索阶段。",
    },
    "platform": {
        "name_cn": "互联网平台与数字服务",
        "summary_cn": "覆盖电商与本地生活、社交内容、数字金融科技及互动娱乐，拥有庞大用户规模与 AI 变现场景。",
    },
}

# Known non-US / private / invalid tickers to exclude from tracks & relations
EXCLUDED_TICKERS = {
    "EA",    # Privatized/delisted 2026-08
    "PSTG",  # Failing on Yahoo Finance
    "CFLT",  # Failing on Yahoo Finance
    "SPCX",  # Private/non-standard ticker
    "SKHY",  # Non-US
    "QNT",   # Non-US/private
    "CBRS",  # Private
    "BSP",   # Private
    "FPS",   # Non-standard
}


def _clean_metric(raw: dict[str, Any] | None) -> dict[str, Any] | None:
    if not raw or not isinstance(raw, dict):
        return None
    val = raw.get("value_zh") or raw.get("value") or raw.get("value_en")
    if not val:
        return None
    return {
        "value": str(val),
        "label_cn": str(raw.get("label_zh") or ""),
        "source": str(raw.get("source") or ""),
        "source_date": str(raw.get("source_date") or ""),
    }


def main() -> None:
    ai_chain = json.loads((DATA_DIR / "ai_chain.json").read_text(encoding="utf-8"))
    pd_stages = json.loads((PD_DIR / "chain_stages.json").read_text(encoding="utf-8"))
    pd_photonics = json.loads((PD_DIR / "photonics_chain.json").read_text(encoding="utf-8"))
    pd_supply = json.loads((PD_DIR / "supply_relations.json").read_text(encoding="utf-8"))

    # Load currently active symbols in MongoDB market_snapshots
    db = MongoClient("mongodb://localhost:27017")["carlin_dash"]
    snap_syms: set[str] = {
        str(d["symbol"]) for d in db["market_snapshots"].find({}, {"symbol": 1}) if d.get("symbol")
    }

    # Index PanicDash chain_stages segments by id
    seg_by_id: dict[str, dict[str, Any]] = {}
    for st in pd_stages:
        for seg in st.get("segments", []):
            seg_by_id[str(seg["id"])] = seg

    # Load company Chinese names & blurbs from companies.csv
    company_meta: dict[str, dict[str, str]] = {}
    tracks_raw: dict[str, dict[str, Any]] = {}
    with (PD_DIR / "companies.csv").open(encoding="utf-8") as f:
        for row in csv.DictReader(f):
            sym = row["ticker"].strip().upper()
            if not sym or sym in EXCLUDED_TICKERS or row.get("status_note"):
                continue
            company_meta[sym] = {
                "name_cn": row.get("name_zh", "").strip() or sym,
                "name_en": row.get("name_en", "").strip() or sym,
                "blurb_cn": row.get("blurb_zh", "").strip(),
            }
            tid = row.get("track_id", "").strip()
            if tid == "other-covered" or tid not in TRACK_META_CN:
                continue
            # Keep only symbols covered in our market_snapshots universe
            if sym not in snap_syms:
                continue
            t_entry = tracks_raw.setdefault(
                tid,
                {
                    "key": tid,
                    "name_cn": TRACK_META_CN[tid]["name_cn"],
                    "summary_cn": TRACK_META_CN[tid]["summary_cn"],
                    "has_photonics_zoom": tid == "optical-network",
                    "subtracks": {},
                },
            )
            sub_id = row.get("sub_id", "").strip() or "general"
            sub_zh = row.get("sub_zh", "").strip() or "综合"
            sub_entry = t_entry["subtracks"].setdefault(
                sub_id, {"key": sub_id, "name_cn": sub_zh, "symbols": []}
            )
            if sym not in sub_entry["symbols"]:
                sub_entry["symbols"].append(sym)

    # 1. Build canonical 8-layer AI chain enriched with TAM/CAGR benchmarks
    clean_stages: list[dict[str, Any]] = []
    for st in ai_chain.get("stages", []):
        st_key = str(st["key"])
        clean_subs: list[dict[str, Any]] = []
        for sub in st.get("subsectors", []):
            sub_key = str(sub["key"])
            syms = [s for s in sub.get("symbols", []) if s not in EXCLUDED_TICKERS]
            pd_seg_id = SUBSECTOR_BENCHMARK_MAP.get(sub_key)
            pd_seg = seg_by_id.get(pd_seg_id) if pd_seg_id else None
            clean_subs.append(
                {
                    "key": sub_key,
                    "name_cn": str(sub["name_cn"]),
                    "symbols": syms,
                    "tam": _clean_metric(pd_seg.get("tam")) if pd_seg else None,
                    "growth": _clean_metric(pd_seg.get("growth")) if pd_seg else None,
                    "margin": _clean_metric(pd_seg.get("margin")) if pd_seg else None,
                    "has_photonics_zoom": sub_key in ("optical_cpo", "fiber_optical"),
                }
            )
        clean_stages.append(
            {
                "key": st_key,
                "name_cn": str(st["name_cn"]),
                "name_en": str(st.get("name_en", "")),
                "summary_cn": STAGE_SUMMARY_CN.get(st_key, ""),
                "has_photonics_zoom": st_key == "datacenter_networking",
                "subsectors": clean_subs,
            }
        )

    # 2. Build 8-segment Photonics deep-dive chain
    clean_photonics: list[dict[str, Any]] = []
    for seg in pd_photonics:
        seg_id = str(seg["id"])
        syms = [s for s in seg.get("companies", []) if s not in EXCLUDED_TICKERS]
        clean_photonics.append(
            {
                "key": seg_id,
                "name_cn": str(seg["name_zh"]),
                "name_en": str(seg.get("name_en", "")),
                "summary_cn": PHOTONICS_SUMMARY_CN.get(seg_id, ""),
                "tam": _clean_metric(seg.get("tam")),
                "growth": _clean_metric(seg.get("growth")),
                "symbols": syms,
            }
        )

    # 3. Build 14 formal tracks in canonical order
    clean_tracks: list[dict[str, Any]] = []
    for tid in TRACK_META_CN:
        t_entry = tracks_raw.get(tid)
        if not t_entry:
            continue
        subtracks = sorted(
            t_entry["subtracks"].values(),
            key=lambda x: -len(x["symbols"]),
        )
        clean_tracks.append(
            {
                "key": t_entry["key"],
                "name_cn": t_entry["name_cn"],
                "summary_cn": t_entry["summary_cn"],
                "has_photonics_zoom": t_entry["has_photonics_zoom"],
                "subtracks": subtracks,
            }
        )

    # 4. Build cleaned & symmetrized supply/competitor relation map
    clean_relations: dict[str, dict[str, list[dict[str, str]]]] = {}
    seen_edges: dict[str, dict[str, set[str]]] = {}

    def _add_edge(src: str, kind: str, target: str, note: str) -> None:
        if src == target or src in EXCLUDED_TICKERS or target in EXCLUDED_TICKERS:
            return
        by_kind = seen_edges.setdefault(src, {})
        targets = by_kind.setdefault(kind, set())
        if target in targets:
            return
        targets.add(target)
        target_meta = company_meta.get(target, {})
        clean_relations.setdefault(src, {}).setdefault(kind, []).append(
            {
                "symbol": target,
                "name_cn": target_meta.get("name_cn", target),
                "note": note,
            }
        )

    # First pass: direct authored edges
    for raw_sym, rels in sorted(pd_supply.items()):
        sym = str(raw_sym).strip().upper()
        if sym in EXCLUDED_TICKERS or not isinstance(rels, dict):
            continue
        for kind in ("suppliers", "customers", "partners", "competitors"):
            for item in rels.get(kind, []) or []:
                target = str(item.get("t") or "").strip().upper()
                if not target or target in EXCLUDED_TICKERS:
                    continue
                _add_edge(sym, kind, target, str(item.get("note") or "").strip())

    # Second pass: symmetrize inverse edges (competitors<->competitors, partners<->partners,
    # suppliers<->customers) so clicking either side always shows mutual relations
    inverse_map = {
        "competitors": ("competitors", "互为竞品"),
        "partners": ("partners", "战略合作"),
        "suppliers": ("customers", "下游客户"),
        "customers": ("suppliers", "上游供应"),
    }
    direct_snapshot = {
        sym: {k: list(v) for k, v in kinds.items()} for sym, kinds in clean_relations.items()
    }
    for src, kinds in direct_snapshot.items():
        src_name = company_meta.get(src, {}).get("name_cn", src)
        for kind, items in kinds.items():
            inv_kind, inv_prefix = inverse_map[kind]
            for it in items:
                target = it["symbol"]
                raw_note = it["note"]
                inv_note = (
                    f"{inv_prefix}（{src_name}：{raw_note}）"
                    if raw_note
                    else f"与 {src_name} 存在{inv_prefix}关系"
                )
                _add_edge(target, inv_kind, src, inv_note)

    clean_relations = dict(sorted(clean_relations.items()))

    # 5. Collect Chinese display names for all referenced symbols
    referenced_syms: set[str] = set(clean_relations.keys())
    for st in clean_stages:
        for sub in st["subsectors"]:
            referenced_syms.update(sub["symbols"])
    for seg in clean_photonics:
        referenced_syms.update(seg["symbols"])
    for tr in clean_tracks:
        for sub in tr["subtracks"]:
            referenced_syms.update(sub["symbols"])
    for rels in clean_relations.values():
        for items in rels.values():
            for it in items:
                referenced_syms.add(it["symbol"])

    symbol_profiles = {
        sym: company_meta[sym]
        for sym in sorted(referenced_syms)
        if sym in company_meta
    }

    payload = {
        "version": "1.0.0",
        "ai_stages": clean_stages,
        "photonics_segments": clean_photonics,
        "tracks": clean_tracks,
        "supply_relations": clean_relations,
        "symbol_profiles": symbol_profiles,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Wrote {OUT_PATH}")
    print(f"  ai_stages: {len(clean_stages)} stages, {sum(len(s['subsectors']) for s in clean_stages)} subsectors")
    print(f"  photonics_segments: {len(clean_photonics)} segments")
    print(f"  tracks: {len(clean_tracks)} tracks, {sum(len(sub['symbols']) for t in clean_tracks for sub in t['subtracks'])} track-symbol entries")
    print(f"  supply_relations: {len(clean_relations)} companies")
    print(f"  symbol_profiles: {len(symbol_profiles)} profiles")


if __name__ == "__main__":
    main()
