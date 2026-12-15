"""Pure rule-based news cleaning, symbol extraction, and tagging for /wire.

100% deterministic, zero AI / zero LLM API key required.
"""

from __future__ import annotations

import re
from typing import Literal

WireCategory = Literal["macro", "earnings", "sec_8k", "mover", "rating", "news"]
WireSentiment = Literal["bullish", "bearish", "neutral"]

_PROMO_LINE_PATTERNS = [
    re.compile(r"https?://t\.me/\S+"),
    re.compile(r"#BubbleSeek\w*"),
    re.compile(r"(?i)@?BubbleSeek\w*"),
    re.compile(r"(?:关注|加入|订阅|点击)(?:频道|群组|电报|Telegram).*"),
]

_DECORATIVE_HEADER_RE = re.compile(
    r"^[🟦🟪🟨🟩🟥]\s*#[^\n]+\n?",
)
_TRAILING_ET_STAMP_RE = re.compile(
    r"\n?\d{1,2}/\d{1,2}\s+\d{1,2}:\d{2}\s*美东(?:\s*\([^)]*\))?\s*$",
)

_PSEUDO_CASHTAGS = frozenset(
    {
        "MACRO",
        "USD",
        "FED",
        "CRYPTO",
        "BTC",
        "ETH",
        "OIL",
        "GOLD",
        "SPX",
        "NDX",
        "DJI",
        "VIX",
    }
)

_SPAM_KEYWORDS = (
    "#大V",
    "广告",
    "推广",
    "返佣",
    "手续费折扣",
    "邀请码",
    "优惠码",
    "开户福利",
    "加微信",
    "私聊领取",
    "限时优惠",
    "抽奖送",
)

_TICKER_STOPWORDS = frozenset(
    {
        "A",
        "I",
        "US",
        "USA",
        "UK",
        "EU",
        "UN",
        "CN",
        "JP",
        "CEO",
        "CFO",
        "COO",
        "CTO",
        "CIO",
        "SEC",
        "FED",
        "FOMC",
        "CPI",
        "PPI",
        "PCE",
        "GDP",
        "PMI",
        "NFP",
        "ETF",
        "ETN",
        "IPO",
        "SPAC",
        "MNA",
        "AI",
        "AGI",
        "LLM",
        "GPU",
        "CPU",
        "NPU",
        "TPU",
        "ASIC",
        "DRAM",
        "HBM",
        "NAND",
        "SSD",
        "RAM",
        "API",
        "SDK",
        "UI",
        "UX",
        "IT",
        "PC",
        "TV",
        "EV",
        "VR",
        "AR",
        "XR",
        "USD",
        "EUR",
        "GBP",
        "JPY",
        "CNY",
        "RMB",
        "HKD",
        "Q1",
        "Q2",
        "Q3",
        "Q4",
        "FY",
        "YOY",
        "QOQ",
        "MOM",
        "EPS",
        "PE",
        "PS",
        "PB",
        "ROE",
        "ROA",
        "FCF",
        "BPS",
        "ET",
        "EST",
        "EDT",
        "UTC",
        "PST",
        "PDT",
        "GMT",
        "AM",
        "PM",
        "PR",
        "IR",
        "HR",
        "FDA",
        "DOJ",
        "FTC",
        "DOD",
        "NATO",
        "OPEC",
        "WSJ",
        "CNBC",
        "FT",
        "BBG",
        "NYSE",
        "OTC",
        "BTC",
        "ETH",
        "SOL",
        "XRP",
        "USDT",
        "USDC",
        "HTTP",
        "HTTPS",
        "URL",
        "HTML",
        "JSON",
        "PDF",
        "XML",
        "CSV",
        "AT",
        "BY",
        "FOR",
        "FROM",
        "IN",
        "OF",
        "ON",
        "OR",
        "TO",
        "THE",
        "AND",
        "VS",
        "NEW",
        "TOP",
        "ALL",
        "ESG",
    }
)

_CN_COMPANY_ALIASES: tuple[tuple[str, str], ...] = (
    ("英伟达", "NVDA"),
    ("苹果", "AAPL"),
    ("特斯拉", "TSLA"),
    ("微软", "MSFT"),
    ("谷歌", "GOOGL"),
    ("Alphabet", "GOOGL"),
    ("亚马逊", "AMZN"),
    ("Meta", "META"),
    ("脸书", "META"),
    ("博通", "AVGO"),
    ("台积电", "TSM"),
    ("超微半导体", "AMD"),
    ("英特尔", "INTC"),
    ("美光", "MU"),
    ("奈飞", "NFLX"),
    ("甲骨文", "ORCL"),
    ("Oracle", "ORCL"),
    ("Nvidia", "NVDA"),
    ("Apple", "AAPL"),
    ("Tesla", "TSLA"),
    ("Microsoft", "MSFT"),
    ("Amazon", "AMZN"),
    ("Intel", "INTC"),
    ("Broadcom", "AVGO"),
    ("Micron", "MU"),
    ("Netflix", "NFLX"),
    ("Qualcomm", "QCOM"),
    ("TSMC", "TSM"),
    ("阿斯麦", "ASML"),
    ("高通", "QCOM"),
    ("帕兰蒂尔", "PLTR"),
    ("Palantir", "PLTR"),
    ("礼来", "LLY"),
    ("联合健康", "UNH"),
    ("伯克希尔", "BRK-B"),
    ("摩根大通", "JPM"),
    ("高盛", "GS"),
    ("标普500", "SPY"),
    ("纳斯达克", "QQQ"),
    ("纳指", "QQQ"),
    ("道指", "DIA"),
    ("罗素2000", "IWM"),
)

_EARNINGS_KEYWORDS = (
    "财报",
    "营收",
    "每股收益",
    "业绩",
    "指引",
    "净利润",
    "毛利率",
    "季报",
    "年报",
    "EPS",
    "Guidance",
    "guidance",
    "earnings",
    "revenue",
    "quarter",
    "Q1",
    "Q2",
    "Q3",
    "Q4",
)

_MACRO_KEYWORDS = (
    "$MACRO",
    "美联储",
    "鲍威尔",
    "降息",
    "加息",
    "利率",
    "通胀",
    "非农",
    "失业率",
    "关税",
    "美债",
    "国债拍卖",
    "联邦基金",
    "红皮书",
    "收益率",
    "央行",
    "财政部",
    "特朗普",
    "白宫",
    "原油",
    "欧佩克",
    "Fed",
    "FOMC",
    "Powell",
    "CPI",
    "PPI",
    "PCE",
    "GDP",
    "OPEC",
)

_RATING_KEYWORDS = (
    "目标价",
    "评级",
    "重申",
    "维持",
    "上调至",
    "下调至",
    "跑赢大盘",
    "price target",
    "downgrade",
    "upgrade",
)

_MOVER_KEYWORDS = (
    "盘前",
    "盘后",
    "异动",
    "暴涨",
    "暴跌",
    "大涨",
    "大跌",
    "飙升",
    "跳水",
    "新高",
    "新低",
    "涨超",
    "跌超",
    "飙涨",
    "重挫",
    "拉升",
    "熔断",
)

_SEC_KEYWORDS = (
    "8-K",
    "Form 4",
    "SEC",
    "备案",
    "高管减持",
    "高管增持",
    "股份回购",
    "要约收购",
    "并购协议",
)

_BULLISH_KEYWORDS = (
    "大涨",
    "暴涨",
    "飙升",
    "飙涨",
    "新高",
    "上调",
    "超预期",
    "回购",
    "增持",
    "买入",
    "获批",
    "突破",
    "强劲",
    "利好",
    "上修",
    "加仓",
    "涨超",
    "上涨",
    "反弹",
    "看涨",
    "签约",
    "中标",
    "beat",
    "upgrade",
    "surge",
    "soar",
    "rally",
    "buyback",
    "bullish",
    "record high",
)

_BEARISH_KEYWORDS = (
    "暴跌",
    "大跌",
    "跳水",
    "新低",
    "下调",
    "不及预期",
    "低于预期",
    "减持",
    "卖出",
    "调查",
    "起诉",
    "违约",
    "裁员",
    "推迟",
    "利空",
    "下修",
    "降级",
    "跌超",
    "下跌",
    "重挫",
    "看跌",
    "警告",
    "风险",
    "暂停",
    "召回",
    "miss",
    "downgrade",
    "plunge",
    "slump",
    "drop",
    "fall",
    "layoff",
    "lawsuit",
    "probe",
    "bearish",
)

_CASHTAG_RE = re.compile(r"\$([A-Z]{1,5}(?:[.-][A-Z])?)\b")
_UPPER_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9_])([A-Z]{2,5})(?![A-Za-z0-9_])")


def clean_wire_text(raw_text: str) -> str:
    """Remove channel headers, watermarks, invite links, trailing ET stamps, and extra space."""
    text = raw_text.strip()
    text = _DECORATIVE_HEADER_RE.sub("", text)
    for pat in _PROMO_LINE_PATTERNS:
        text = pat.sub("", text)
    lines = [line.strip() for line in text.splitlines()]
    non_empty = [line for line in lines if line]
    cleaned = "\n".join(non_empty)
    cleaned = _TRAILING_ET_STAMP_RE.sub("", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    return cleaned.strip()


def should_keep_wire_item(raw_text: str) -> bool:
    """Filter out empty, too-short, or promotional/spam/#大V wire messages."""
    if any(kw in raw_text for kw in _SPAM_KEYWORDS):
        return False
    cleaned = clean_wire_text(raw_text)
    if len(cleaned) < 8:
        return False
    return not any(kw in cleaned for kw in _SPAM_KEYWORDS)


def extract_symbols(
    text: str,
    valid_symbols: set[str] | None = None,
) -> list[str]:
    """Extract US stock/ETF ticker symbols using cashtags, tokens, and Chinese aliases."""
    found: list[str] = []
    seen: set[str] = set()

    def _add(sym: str, *, explicit_cashtag: bool = False) -> None:
        normalized = sym.upper().replace(".", "-")
        if normalized in seen or normalized in _TICKER_STOPWORDS or normalized in _PSEUDO_CASHTAGS:
            return
        if not explicit_cashtag and valid_symbols is not None and normalized not in valid_symbols:
            return
        seen.add(normalized)
        found.append(normalized)

    for match in _CASHTAG_RE.finditer(text):
        _add(match.group(1), explicit_cashtag=True)

    lowered = text.lower()
    for alias, ticker in _CN_COMPANY_ALIASES:
        if alias.isascii():
            if re.search(rf"\b{re.escape(alias.lower())}\b", lowered):
                _add(ticker)
        elif alias in text:
            _add(ticker)

    for match in _UPPER_TOKEN_RE.finditer(text):
        token = match.group(1)
        if token in _TICKER_STOPWORDS:
            continue
        # Without a valid_symbols universe, ignore 2-letter uppercase tokens unless cashtagged
        if valid_symbols is None and len(token) < 3:
            continue
        _add(token)

    return found


def classify_category(text: str, source: str = "bubbleseek") -> WireCategory:
    """Classify a wire item into macro, earnings, sec_8k, mover, rating, or news."""
    if source == "sec_8k":
        return "sec_8k"
    if any(kw in text for kw in _SEC_KEYWORDS):
        return "sec_8k"
    if any(kw in text for kw in _EARNINGS_KEYWORDS):
        return "earnings"
    if any(kw in text for kw in _MACRO_KEYWORDS):
        return "macro"
    if any(kw in text for kw in _RATING_KEYWORDS):
        return "rating"
    if any(kw in text for kw in _MOVER_KEYWORDS):
        return "mover"
    return "news"


def classify_sentiment(text: str) -> WireSentiment:
    """Determine bullish / bearish / neutral sentiment via keyword & option-flow scoring."""
    if "#期权" in text or "期权异动" in text:
        if "Call" in text and "Ask侧" in text:
            return "bullish"
        if "Put" in text and "Ask侧" in text:
            return "bearish"
        if "Call" in text and "Bid侧" in text:
            return "bearish"
        if "Put" in text and "Bid侧" in text:
            return "bullish"

    lowered = text.lower()
    bull_score = sum(1 for kw in _BULLISH_KEYWORDS if kw.lower() in lowered)
    bear_score = sum(1 for kw in _BEARISH_KEYWORDS if kw.lower() in lowered)
    if bull_score > bear_score:
        return "bullish"
    if bear_score > bull_score:
        return "bearish"
    return "neutral"
