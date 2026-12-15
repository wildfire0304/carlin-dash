from carlin_dash.domain.wire import (
    classify_category,
    classify_sentiment,
    clean_wire_text,
    extract_symbols,
    should_keep_wire_item,
)


def test_clean_wire_text_strips_watermarks_and_links() -> None:
    raw = (
        "🟦 #新闻 · 财经快讯 · $FBNC\n"
        "First Bancorp宣布派发现金股息\n"
        "12/15 09:08 美东\n"
        "#BubbleSeekNews @BubbleSeekNews https://t.me/BubbleSeekNews"
    )
    assert clean_wire_text(raw) == "First Bancorp宣布派发现金股息"


def test_should_keep_wire_item_filters_spam_and_short_text() -> None:
    assert should_keep_wire_item("短") is False
    assert should_keep_wire_item("限时优惠！点击加微信领取开户福利和返佣") is False
    assert should_keep_wire_item("🟪 #大V · The Market Ear ✧\n比特币杠杆清理") is False
    meme_post = "🟪 #大V · Diamond Trades ✧\n我不知道谁需要听到这个，但圣诞老人是假的"
    assert should_keep_wire_item(meme_post) is False
    assert should_keep_wire_item("美联储主席鲍威尔称将密切关注通胀数据变化") is True


def test_extract_symbols_handles_cashtags_aliases_and_stopwords() -> None:
    text = "英伟达 $NVDA 和 $FBNC 与 AMD 大涨，SEC 与 $MACRO 影响有限，TSLA 跟涨"
    universe = {"NVDA", "AMD", "TSLA", "AAPL", "QQQ", "ORCL"}
    assert extract_symbols(text, valid_symbols=universe) == ["NVDA", "FBNC", "AMD", "TSLA"]
    orcl_text = "Oracle's strong quarterly results lift AI trade"
    assert extract_symbols(orcl_text, valid_symbols=universe) == ["ORCL"]


def test_extract_symbols_without_universe_skips_stopwords() -> None:
    text = "FOMC 会议前，$SPY 与 PLTR 成交活跃，CEO 发表讲话"
    assert extract_symbols(text) == ["SPY", "PLTR"]


def test_classify_category_priorities() -> None:
    assert classify_category("NVDA 提交 8-K 文件", source="sec_8k") == "sec_8k"
    assert classify_category("苹果 Q4 财报营收与 EPS 超预期") == "earnings"
    assert classify_category("美联储 FOMC 宣布维持利率不变，鲍威尔发言") == "macro"
    assert classify_category("TSLA 盘前大涨 6.5%，成交量明显放大") == "mover"
    assert classify_category("Stifel重申对Alphabet的持有评级，目标价300美元") == "rating"
    assert classify_category("美国红皮书年率实际9.8% $MACRO") == "macro"
    assert classify_category("微软发布新版企业开发工具包") == "news"


def test_classify_sentiment_scores_keywords() -> None:
    assert classify_sentiment("回购规模扩大且业绩超预期，股价盘前大涨") == "bullish"
    assert classify_sentiment("公司遭遇监管调查并下调全年指引，股价跳水") == "bearish"
    assert classify_sentiment("公司宣布将于下周召开年度股东大会") == "neutral"
