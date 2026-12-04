import { createContext, ReactNode, useCallback, useContext, useState } from 'react';
import { IconCheck, IconX } from './icons';

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

interface ToastCtx {
  toast: (kind: Toast['kind'], message: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
}

const Ctx = createContext<ToastCtx>({ toast: () => {}, success: () => {}, error: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((kind: Toast['kind'], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-4), { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const value: ToastCtx = {
    toast,
    success: (m) => toast('success', m),
    error: (m) => toast('error', m),
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[340px] flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-in pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm shadow-xl backdrop-blur ${
              t.kind === 'success'
                ? 'border-[rgba(63,185,80,0.4)] bg-[rgba(20,30,20,0.92)] text-[var(--color-ok)]'
                : t.kind === 'error'
                  ? 'border-[rgba(239,91,82,0.4)] bg-[rgba(35,15,15,0.92)] text-[var(--color-danger)]'
                  : 'border-[var(--color-border)] bg-[var(--color-panel)]/95 text-[var(--color-text)]'
            }`}
          >
            <span className="mt-0.5 shrink-0">
              {t.kind === 'success' ? <IconCheck width={15} height={15} /> : t.kind === 'error' ? <IconX width={15} height={15} /> : null}
            </span>
            <span className="flex-1 leading-snug">{t.message}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
