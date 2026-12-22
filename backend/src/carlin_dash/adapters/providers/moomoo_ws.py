"""Moomoo Cloud WebSocket quote & K-line relay hub.

Maintains a single upstream ``wss://webapi-quote.moomoo.com/ws`` connection
authenticated via Ed25519 API Key signature, multiplexing real-time ``QUOTE``
and ``KLINE`` (1m / 5m) updates to any number of connected frontend WebSocket
clients with automatic reference-counted subscribe/unsubscribe and reconnect.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import ssl
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import certifi
import structlog
import websockets
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from websockets.asyncio.client import ClientConnection

logger = structlog.get_logger(__name__)

MOOMOO_WS_URL = "wss://webapi-quote.moomoo.com/ws"
_ET_TZ = ZoneInfo("America/New_York")
_PERIOD_SECONDS: dict[str, int] = {"1m": 60, "5m": 300, "15m": 900, "60m": 3600}
_UNSUBSCRIBE_GRACE_SEC = 20.0
_QUOTE_MIN_INTERVAL_SEC = 0.30
_ORDERBOOK_MIN_INTERVAL_SEC = 0.40


def _load_private_key(pem_inline: str, pem_path: str) -> Ed25519PrivateKey | None:
    raw_bytes: bytes | None = None
    if pem_inline.strip():
        normalized = pem_inline.strip().replace("\\n", "\n")
        raw_bytes = normalized.encode("utf-8")
    elif pem_path.strip():
        p = Path(pem_path.strip())
        if not p.is_absolute():
            # Resolve relative to backend root or cwd
            candidates = [Path.cwd() / p, Path(__file__).resolve().parents[3] / p]
            for cand in candidates:
                if cand.is_file():
                    p = cand
                    break
        if p.is_file():
            raw_bytes = p.read_bytes()

    if not raw_bytes:
        return None
    try:
        key = load_pem_private_key(raw_bytes, password=None)
        if isinstance(key, Ed25519PrivateKey):
            return key
        logger.warning("moomoo_ws.unsupported_key_type", key_type=type(key).__name__)
    except Exception as exc:
        logger.warning("moomoo_ws.key_load_failed", error=str(exc))
    return None


def _to_moomoo_symbol(symbol: str) -> str:
    s = symbol.strip().upper()
    if "." in s and s.split(".", 1)[0] in {"US", "HK", "SH", "SZ", "SG"}:
        return s
    return f"US.{s}"


def _from_moomoo_symbol(moomoo_sym: str) -> str:
    if "." in moomoo_sym:
        return moomoo_sym.split(".", 1)[1].upper()
    return moomoo_sym.upper()


def _format_kline_bar(period: str, item: dict[str, Any]) -> dict[str, Any] | None:
    """Convert Moomoo KLINE entry (close-aligned time_ms) into bar-start ET ISO format."""
    time_ms = item.get("time_ms")
    o = item.get("open_price")
    h = item.get("high_price")
    lo = item.get("low_price")
    c = item.get("close_price")
    if time_ms is None or o is None or h is None or lo is None or c is None:
        return None
    period_sec = _PERIOD_SECONDS.get(period, 60)
    # Moomoo's time_ms marks the bar close; align to bar open to match Yahoo historical bars.
    start_sec = (int(time_ms) / 1000.0) - period_sec
    et_dt = datetime.fromtimestamp(start_sec, tz=UTC).astimezone(_ET_TZ)
    return {
        "t": et_dt.isoformat(),
        "o": round(float(o), 4),
        "h": round(float(h), 4),
        "l": round(float(lo), 4),
        "c": round(float(c), 4),
        "v": round(float(item.get("volume") or 0.0), 0),
    }


def _extract_session_block(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or raw.get("price") is None:
        return None
    price = float(raw["price"])
    if price <= 0:
        return None
    return {
        "price": round(price, 4),
        "high": round(float(raw["high_price"]), 4) if raw.get("high_price") else None,
        "low": round(float(raw["low_price"]), 4) if raw.get("low_price") else None,
        "volume": round(float(raw.get("volume") or 0.0), 0),
        "data_time_ms": int(raw["data_time_ms"]) if raw.get("data_time_ms") else None,
    }


def _format_quote_event(symbol: str, data: dict[str, Any], ts_ms: int) -> dict[str, Any] | None:
    last_price = data.get("last_price")
    if last_price is None:
        return None
    price = float(last_price)
    prev_close = float(data["prev_close_price"]) if data.get("prev_close_price") else None
    change_pct = (
        round(((price - prev_close) / prev_close) * 100.0, 2)
        if prev_close and prev_close > 0
        else None
    )
    pre_block = _extract_session_block(data.get("pre_market"))
    post_block = _extract_session_block(data.get("after_market"))
    overnight_block = _extract_session_block(data.get("overnight"))
    return {
        "type": "quote",
        "symbol": symbol,
        "price": round(price, 4),
        "prev_close": round(prev_close, 4) if prev_close is not None else None,
        "change_pct": change_pct,
        "open": round(float(data["open_price"]), 4) if data.get("open_price") else None,
        "high": round(float(data["high_price"]), 4) if data.get("high_price") else None,
        "low": round(float(data["low_price"]), 4) if data.get("low_price") else None,
        "volume": round(float(data.get("volume") or 0.0), 0),
        "data_time_ms": int(data["data_time_ms"]) if data.get("data_time_ms") else ts_ms,
        "pre_price": pre_block["price"] if pre_block else None,
        "post_price": post_block["price"] if post_block else None,
        "overnight_price": overnight_block["price"] if overnight_block else None,
        "pre_market": pre_block,
        "after_market": post_block,
        "overnight": overnight_block,
        "ts": ts_ms,
    }


class MoomooWsHub:
    """Singleton upstream WebSocket hub shared by all FastAPI WS client connections."""

    def __init__(self, api_key: str, private_key_inline: str = "", private_key_path: str = "") -> None:
        self._api_key = api_key.strip()
        self._private_key = _load_private_key(private_key_inline, private_key_path)
        self._ssl_ctx = ssl.create_default_context(cafile=certifi.where())

        # Subscribers keyed by uppercase ticker (e.g. "NVDA") -> set of (period, queue)
        self._subs: dict[str, set[tuple[str, asyncio.Queue[dict[str, Any]]]]] = {}
        self._active_quote_syms: set[str] = set()
        self._active_kline_keys: set[tuple[str, str]] = set()
        self._unsub_timers: dict[str, asyncio.Task[None]] = {}
        self._last_quote_sent: dict[str, float] = {}
        self._last_ob_sent: dict[str, float] = {}

        self._ws: ClientConnection | None = None
        self._connected = False
        self._runner_task: asyncio.Task[None] | None = None
        self._closing = False
        self._lock = asyncio.Lock()

    @property
    def configured(self) -> bool:
        return bool(self._api_key and self._private_key is not None)

    @property
    def connected(self) -> bool:
        return self._connected

    async def subscribe(
        self,
        symbol: str,
        period: str,
    ) -> asyncio.Queue[dict[str, Any]]:
        """Register a client queue for real-time quote + kline updates."""
        sym = symbol.strip().upper()
        norm_period = period if period in _PERIOD_SECONDS else "5m"
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=64)

        async with self._lock:
            # Cancel any pending grace-period unsubscribe for this symbol
            timer = self._unsub_timers.pop(sym, None)
            if timer:
                timer.cancel()

            self._subs.setdefault(sym, set()).add((norm_period, queue))

            if self.configured and not self._closing and (self._runner_task is None or self._runner_task.done()):
                self._runner_task = asyncio.create_task(self._run_loop(), name="moomoo-ws-hub")

            need_quote = sym not in self._active_quote_syms
            need_kline = (sym, norm_period) not in self._active_kline_keys
            if self._connected and self._ws is not None and (need_quote or need_kline):
                await self._send_subscribe(
                    self._ws,
                    quote_syms=[sym] if need_quote else [],
                    kline_pairs=[(sym, norm_period)] if need_kline else [],
                )
            if need_quote:
                self._active_quote_syms.add(sym)
            if need_kline:
                self._active_kline_keys.add((sym, norm_period))

        return queue

    async def unsubscribe(
        self,
        symbol: str,
        period: str,
        queue: asyncio.Queue[dict[str, Any]],
    ) -> None:
        sym = symbol.strip().upper()
        norm_period = period if period in _PERIOD_SECONDS else "5m"
        async with self._lock:
            bucket = self._subs.get(sym)
            if bucket:
                bucket.discard((norm_period, queue))
                if not bucket:
                    self._subs.pop(sym, None)
                    # Schedule delayed upstream unsubscribe so quick page refreshes don't churn
                    self._unsub_timers[sym] = asyncio.create_task(
                        self._delayed_unsubscribe(sym)
                    )

    async def _delayed_unsubscribe(self, sym: str) -> None:
        try:
            await asyncio.sleep(_UNSUBSCRIBE_GRACE_SEC)
        except asyncio.CancelledError:
            return
        async with self._lock:
            self._unsub_timers.pop(sym, None)
            if sym in self._subs:
                return
            had_quote = sym in self._active_quote_syms
            kline_pairs = [k for k in self._active_kline_keys if k[0] == sym]
            self._active_quote_syms.discard(sym)
            for k in kline_pairs:
                self._active_kline_keys.discard(k)
            if self._connected and self._ws is not None and (had_quote or kline_pairs):
                await self._send_unsubscribe(
                    self._ws,
                    quote_syms=[sym] if had_quote else [],
                    kline_pairs=kline_pairs,
                )

    async def close(self) -> None:
        self._closing = True
        for timer in self._unsub_timers.values():
            timer.cancel()
        self._unsub_timers.clear()
        if self._ws is not None:
            with contextlib.suppress(Exception):
                await self._ws.close()
        if self._runner_task is not None:
            self._runner_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._runner_task

    def _build_auth_frame(self) -> dict[str, Any]:
        assert self._private_key is not None
        ts_ms = int(time.time() * 1000)
        nonce = uuid.uuid4().hex[:16]
        signing_str = f"{ts_ms}\n{nonce}\nWEBSOCKET\nws/auth"
        sig = base64.b64encode(self._private_key.sign(signing_str.encode("utf-8"))).decode("ascii")
        return {
            "id": f"auth-{uuid.uuid4().hex[:8]}",
            "action": "auth",
            "data": {
                "auth_type": "appkey",
                "credential_id": self._api_key,
                "timestamp_ms": ts_ms,
                "nonce": nonce,
                "authorization": sig,
            },
        }

    async def _send_subscribe(
        self,
        ws: ClientConnection,
        quote_syms: list[str],
        kline_pairs: list[tuple[str, str]],
    ) -> None:
        payload: dict[str, Any] = {"id": f"sub-{uuid.uuid4().hex[:8]}", "action": "subscribe"}
        if quote_syms:
            msyms = [_to_moomoo_symbol(s) for s in quote_syms]
            payload["quote"] = msyms
            payload["order_book"] = msyms
            payload["ticker"] = msyms
        if kline_pairs:
            payload["kline"] = [
                {"symbol": _to_moomoo_symbol(s), "period": p, "adjust": "forward"}
                for s, p in kline_pairs
            ]
        with contextlib.suppress(Exception):
            await ws.send(json.dumps(payload))

    async def _send_unsubscribe(
        self,
        ws: ClientConnection,
        quote_syms: list[str],
        kline_pairs: list[tuple[str, str]],
    ) -> None:
        payload: dict[str, Any] = {"id": f"unsub-{uuid.uuid4().hex[:8]}", "action": "unsubscribe"}
        if quote_syms:
            msyms = [_to_moomoo_symbol(s) for s in quote_syms]
            payload["quote"] = msyms
            payload["order_book"] = msyms
            payload["ticker"] = msyms
        if kline_pairs:
            payload["kline"] = [
                {"symbol": _to_moomoo_symbol(s), "period": p, "adjust": "forward"}
                for s, p in kline_pairs
            ]
        with contextlib.suppress(Exception):
            await ws.send(json.dumps(payload))

    def _broadcast(self, sym: str, event: dict[str, Any], period: str | None = None) -> None:
        bucket = self._subs.get(sym)
        if not bucket:
            return
        for sub_period, q in list(bucket):
            if period is not None and sub_period != period:
                continue
            if q.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    q.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                q.put_nowait(event)

    def _broadcast_all(self, event: dict[str, Any]) -> None:
        for bucket in list(self._subs.values()):
            for _, q in list(bucket):
                if q.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        q.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(event)

    async def _run_loop(self) -> None:
        backoff = 1.0
        while not self._closing:
            try:
                async with websockets.connect(
                    MOOMOO_WS_URL,
                    ssl=self._ssl_ctx,
                    open_timeout=10,
                    ping_interval=20,
                    ping_timeout=20,
                ) as ws:
                    await ws.send(json.dumps(self._build_auth_frame()))
                    raw_auth = await asyncio.wait_for(ws.recv(), timeout=10)
                    auth_resp = json.loads(raw_auth)
                    if "session_id" not in auth_resp:
                        logger.warning("moomoo_ws.auth_failed", response=auth_resp)
                        await asyncio.sleep(min(backoff, 30.0))
                        backoff = min(backoff * 2, 30.0)
                        continue

                    backoff = 1.0
                    async with self._lock:
                        self._ws = ws
                        self._connected = True
                        quote_syms = list(self._active_quote_syms)
                        kline_pairs = list(self._active_kline_keys)
                        if quote_syms or kline_pairs:
                            await self._send_subscribe(ws, quote_syms, kline_pairs)

                    logger.info("moomoo_ws.connected", active_symbols=len(quote_syms))
                    self._broadcast_all({"type": "status", "connected": True, "provider": "moomoo"})

                    async for raw in ws:
                        if isinstance(raw, bytes):
                            raw = raw.decode("utf-8", errors="ignore")
                        try:
                            msg = json.loads(raw)
                        except json.JSONDecodeError:
                            continue
                        self._handle_message(msg)

            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.warning("moomoo_ws.disconnected", error=str(exc), retry_sec=backoff)
            finally:
                self._connected = False
                self._ws = None
                if not self._closing:
                    self._broadcast_all({"type": "status", "connected": False, "provider": "moomoo"})

            if not self._closing:
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 15.0)

    def _handle_message(self, msg: dict[str, Any]) -> None:
        msg_type = msg.get("type")
        if msg_type == "QUOTE":
            sym = _from_moomoo_symbol(str(msg.get("symbol") or ""))
            data = msg.get("data")
            if not sym or not isinstance(data, dict):
                return
            now_mono = time.monotonic()
            if now_mono - self._last_quote_sent.get(sym, 0.0) < _QUOTE_MIN_INTERVAL_SEC:
                return
            ts_ms = int(msg.get("timestamp") or int(time.time() * 1000))
            event = _format_quote_event(sym, data, ts_ms)
            if event is not None:
                self._last_quote_sent[sym] = now_mono
                self._broadcast(sym, event)
        elif msg_type == "KLINE":
            sym = _from_moomoo_symbol(str(msg.get("symbol") or ""))
            data = msg.get("data")
            if not sym or not isinstance(data, dict):
                return
            period = str(data.get("period") or "")
            kl_list = data.get("kl_list")
            if not period or not isinstance(kl_list, list):
                return
            for item in kl_list:
                if not isinstance(item, dict):
                    continue
                bar = _format_kline_bar(period, item)
                if bar is not None:
                    self._broadcast(
                        sym,
                        {"type": "kline", "symbol": sym, "interval": period, "bar": bar},
                        period=period,
                    )
        elif msg_type == "ORDER_BOOK":
            sym = _from_moomoo_symbol(str(msg.get("symbol") or ""))
            data = msg.get("data")
            if not sym or not isinstance(data, dict):
                return
            now_mono = time.monotonic()
            if now_mono - self._last_ob_sent.get(sym, 0.0) < _ORDERBOOK_MIN_INTERVAL_SEC:
                return
            asks_raw = data.get("ask_list") if isinstance(data.get("ask_list"), list) else []
            bids_raw = data.get("bid_list") if isinstance(data.get("bid_list"), list) else []
            asks = [
                {
                    "price": round(float(a["price"]), 4),
                    "volume": round(float(a.get("volume") or 0), 0),
                    "orders": int(a.get("order_count") or 0),
                }
                for a in asks_raw[:10]
                if isinstance(a, dict) and a.get("price") is not None
            ]
            bids = [
                {
                    "price": round(float(b["price"]), 4),
                    "volume": round(float(b.get("volume") or 0), 0),
                    "orders": int(b.get("order_count") or 0),
                }
                for b in bids_raw[:10]
                if isinstance(b, dict) and b.get("price") is not None
            ]
            if not asks and not bids:
                return
            self._last_ob_sent[sym] = now_mono
            ts_ms = int(data.get("data_time_ms") or msg.get("timestamp") or int(time.time() * 1000))
            self._broadcast(
                sym,
                {
                    "type": "orderbook",
                    "symbol": sym,
                    "asks": asks,
                    "bids": bids,
                    "ts": ts_ms,
                },
            )
        elif msg_type == "TICKER":
            sym = _from_moomoo_symbol(str(msg.get("symbol") or ""))
            data = msg.get("data")
            if not sym or not isinstance(data, dict):
                return
            t_list = data.get("ticker_list")
            if not isinstance(t_list, list) or not t_list:
                return
            trades: list[dict[str, Any]] = []
            for item in t_list[-20:]:
                if not isinstance(item, dict) or item.get("price") is None:
                    continue
                price = round(float(item["price"]), 4)
                vol = round(float(item.get("volume") or 0), 0)
                turnover = round(float(item.get("turnover") or (price * vol)), 2)
                direction = str(item.get("direction") or "NEUTRAL").upper()
                trades.append(
                    {
                        "id": str(item.get("sequence") or f"{item.get('time_ms')}-{price}-{vol}"),
                        "ts": int(item.get("time_ms") or msg.get("timestamp") or int(time.time() * 1000)),
                        "price": price,
                        "volume": vol,
                        "turnover": turnover,
                        "side": "buy" if direction == "BUY" else "sell" if direction == "SELL" else "neutral",
                        "is_block": turnover >= 50_000.0,
                    }
                )
            if trades:
                self._broadcast(sym, {"type": "ticker", "symbol": sym, "trades": trades})
