import asyncio
from collections.abc import Awaitable, Callable
from typing import TypeVar

T = TypeVar("T")


class Singleflight:
    """Coalesce concurrent identical async requests into a single upstream call."""

    def __init__(self) -> None:
        self._inflight: dict[str, asyncio.Future[object]] = {}
        self._lock = asyncio.Lock()

    async def do(self, key: str, fn: Callable[[], Awaitable[T]]) -> T:
        async with self._lock:
            existing = self._inflight.get(key)
            if existing is not None:
                is_owner = False
                fut = existing
            else:
                loop = asyncio.get_running_loop()
                fut = loop.create_future()
                self._inflight[key] = fut
                is_owner = True

        if not is_owner:
            result = await asyncio.shield(fut)
            return result  # type: ignore[return-value]

        try:
            value = await fn()
            fut.set_result(value)
            return value
        except BaseException as exc:
            fut.set_exception(exc)
            raise
        finally:
            async with self._lock:
                self._inflight.pop(key, None)
