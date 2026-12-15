"""Zero-key English -> Simplified Chinese translation helper with graceful fallback."""

from __future__ import annotations

import asyncio
import re

import httpx

MYMEMORY_URL = "https://api.mymemory.translated.net/get"
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_ASCII_LETTER_RE = re.compile(r"[A-Za-z]")


def needs_zh_translation(text: str) -> bool:
    """Return True if text appears predominantly English and worth translating."""
    stripped = text.strip()
    if not stripped:
        return False
    ascii_count = len(_ASCII_LETTER_RE.findall(stripped))
    if ascii_count < 12:
        return False
    cjk_count = len(_CJK_RE.findall(stripped))
    return cjk_count * 4 < ascii_count


async def _translate_chunk(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    chunk: str,
) -> str:
    q = chunk.strip()
    if not q or not needs_zh_translation(q):
        return chunk
    # MyMemory free tier accepts up to 500 chars per request
    q_trimmed = q[:460]
    async with sem:
        try:
            resp = await client.get(
                MYMEMORY_URL,
                params={"q": q_trimmed, "langpair": "en|zh-CN"},
            )
            if resp.status_code != 200:
                return chunk
            data = resp.json()
            if data.get("quotaFinished") or data.get("responseStatus") != 200:
                return chunk
            translated = str(data.get("responseData", {}).get("translatedText") or "").strip()
            if not translated or "MYMEMORY WARNING" in translated.upper():
                return chunk
            return translated
        except Exception:
            return chunk


async def translate_batch_en_to_zh(
    texts: list[str],
    concurrency: int = 5,
) -> list[str]:
    """Translate a list of English texts to Simplified Chinese, falling back on error."""
    if not texts:
        return []
    sem = asyncio.Semaphore(concurrency)
    async with httpx.AsyncClient(timeout=6.0) as client:
        results = await asyncio.gather(
            *[_translate_chunk(client, sem, t) for t in texts],
            return_exceptions=True,
        )
    out: list[str] = []
    for orig, res in zip(texts, results, strict=True):
        out.append(res if isinstance(res, str) else orig)
    return out
