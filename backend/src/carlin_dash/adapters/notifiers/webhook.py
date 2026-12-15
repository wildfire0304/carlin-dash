"""Webhook notifiers for Feishu (Lark) and Telegram Bot."""

from __future__ import annotations

from dataclasses import dataclass

import httpx


@dataclass(frozen=True, slots=True)
class WebhookSendResult:
    """Outcome of delivering an alert message to a webhook channel."""

    channel: str
    ok: bool
    detail: str


async def send_feishu_webhook(webhook_url: str, text: str) -> WebhookSendResult:
    """Send a plain text notification to a Feishu custom bot webhook."""
    url = webhook_url.strip()
    if not url:
        return WebhookSendResult(channel="feishu", ok=False, detail="未配置飞书 Webhook URL")
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                url,
                json={"msg_type": "text", "content": {"text": text}},
            )
        if resp.status_code >= 400:
            return WebhookSendResult(
                channel="feishu",
                ok=False,
                detail=f"HTTP {resp.status_code}",
            )
        data = resp.json()
        code = data.get("code", data.get("StatusCode", 0))
        if code not in (0, None):
            return WebhookSendResult(
                channel="feishu",
                ok=False,
                detail=str(data.get("msg") or data.get("StatusMessage") or f"code={code}"),
            )
        return WebhookSendResult(channel="feishu", ok=True, detail="飞书推送成功")
    except Exception as exc:
        return WebhookSendResult(channel="feishu", ok=False, detail=str(exc))


async def send_telegram_webhook(
    bot_token: str,
    chat_id: str,
    text: str,
) -> WebhookSendResult:
    """Send a notification via Telegram Bot API sendMessage."""
    token = bot_token.strip()
    cid = chat_id.strip()
    if not token or not cid:
        return WebhookSendResult(
            channel="telegram",
            ok=False,
            detail="未配置 Telegram Bot Token 或 Chat ID",
        )
    api_url = f"https://api.telegram.org/bot{token}/sendMessage"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                api_url,
                json={"chat_id": cid, "text": text, "disable_web_page_preview": True},
            )
        if resp.status_code >= 400:
            return WebhookSendResult(
                channel="telegram",
                ok=False,
                detail=f"HTTP {resp.status_code}",
            )
        data = resp.json()
        if not data.get("ok"):
            return WebhookSendResult(
                channel="telegram",
                ok=False,
                detail=str(data.get("description") or "Telegram API 返回失败"),
            )
        return WebhookSendResult(channel="telegram", ok=True, detail="Telegram 推送成功")
    except Exception as exc:
        return WebhookSendResult(channel="telegram", ok=False, detail=str(exc))
