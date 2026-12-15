"""Zero-token Telegram public web preview scraper for BubbleSeekNews."""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from datetime import UTC, datetime

import httpx

BUBBLESEEK_PUBLIC_URL = "https://t.me/s/BubbleSeekNews"

_MSG_BLOCK_SPLIT_RE = re.compile(r'(?=<div class="tgme_widget_message_wrap\b)')
_DATA_POST_RE = re.compile(r'data-post="(BubbleSeekNews/\d+)"')
_TEXT_BLOCK_RE = re.compile(
    r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>',
    re.DOTALL,
)
_TIME_RE = re.compile(r'<time[^>]*datetime="([^"]+)"')
_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")


@dataclass(frozen=True, slots=True)
class BubbleSeekRawItem:
    """Raw parsed message from https://t.me/s/BubbleSeekNews."""

    external_id: str
    text: str
    published_at: datetime
    url: str


def parse_bubbleseek_html(page_html: str, limit: int = 40) -> list[BubbleSeekRawItem]:
    """Parse message blocks from Telegram public channel preview HTML."""
    blocks = _MSG_BLOCK_SPLIT_RE.split(page_html)
    items: list[BubbleSeekRawItem] = []

    for block in blocks:
        post_match = _DATA_POST_RE.search(block)
        text_match = _TEXT_BLOCK_RE.search(block)
        time_match = _TIME_RE.search(block)
        if not post_match or not text_match or not time_match:
            continue

        post_id = post_match.group(1)
        raw_inner = _BR_RE.sub("\n", text_match.group(1))
        plain_text = html.unescape(_TAG_RE.sub("", raw_inner)).strip()
        if not plain_text:
            continue

        try:
            dt = datetime.fromisoformat(time_match.group(1))
            dt = dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)
        except ValueError:
            continue

        items.append(
            BubbleSeekRawItem(
                external_id=f"tg:{post_id}",
                text=plain_text,
                published_at=dt,
                url=f"https://t.me/{post_id}",
            )
        )

    items.sort(key=lambda item: item.published_at, reverse=True)
    return items[:limit]


async def fetch_bubbleseek_messages(limit: int = 40) -> list[BubbleSeekRawItem]:
    """Fetch latest messages from https://t.me/s/BubbleSeekNews without API keys."""
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
        resp = await client.get(BUBBLESEEK_PUBLIC_URL, headers=headers)
        resp.raise_for_status()
    return parse_bubbleseek_html(resp.text, limit=limit)
