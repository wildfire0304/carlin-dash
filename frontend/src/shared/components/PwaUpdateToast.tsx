import { applyPwaUpdate, subscribePwaUpdate } from "@/shared/lib/pwa";
import { RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Bottom-center toast shown when a new service worker has been installed and
 * is waiting to take over. Pure additive UI; renders nothing otherwise.
 */
export function PwaUpdateToast() {
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => subscribePwaUpdate(setReady), []);

  if (!ready || dismissed) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[60] flex justify-center px-3">
      <output className="pointer-events-auto flex items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-elevated)]/95 py-1 pl-3 pr-1 text-xs text-[var(--text-primary)] shadow-[var(--shadow-float)] backdrop-blur-xl">
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-brand)]" />
        <span className="whitespace-nowrap">新版本已就绪</span>
        <button
          type="button"
          onClick={applyPwaUpdate}
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--accent-brand)] px-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
        >
          <RefreshCw className="h-3 w-3" strokeWidth={2} />
          立即刷新
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="关闭更新提示"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </output>
    </div>
  );
}
