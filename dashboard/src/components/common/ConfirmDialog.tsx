import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Info, LogOut, X } from 'lucide-react';

export type DialogTone = 'danger' | 'warning' | 'primary';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
  icon?: 'logout' | 'warning' | 'error' | 'info';
}

export interface AlertOptions {
  title: string;
  message: string;
  buttonLabel?: string;
  tone?: DialogTone;
  icon?: 'logout' | 'warning' | 'error' | 'info';
}

interface ActiveDialog {
  mode: 'confirm' | 'alert';
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone: DialogTone;
  icon: 'logout' | 'warning' | 'error' | 'info';
  resolve: (value: boolean) => void;
}

interface ConfirmDialogContextType {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  alert: (options: AlertOptions) => Promise<void>;
}

const ConfirmDialogContext = createContext<ConfirmDialogContextType | undefined>(undefined);

const TONE_STYLES: Record<
  DialogTone,
  { badge: string; button: string }
> = {
  danger: {
    badge: 'bg-red-50 border-red-200 text-red-600',
    button: 'bg-red-600 hover:bg-red-700 border-red-700 text-white shadow-red-500/20',
  },
  warning: {
    badge: 'bg-amber-50 border-amber-200 text-amber-600',
    button: 'bg-amber-600 hover:bg-amber-700 border-amber-700 text-white shadow-amber-500/20',
  },
  primary: {
    badge: 'bg-blue-50 border-blue-200 text-blue-600',
    button: 'bg-blue-600 hover:bg-blue-700 border-blue-700 text-white shadow-blue-500/20',
  },
};

export const ConfirmDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [dialog, setDialog] = useState<ActiveDialog | null>(null);
  const dialogRef = useRef<ActiveDialog | null>(null);
  dialogRef.current = dialog;

  const closeWith = useCallback((result: boolean) => {
    const current = dialogRef.current;
    if (!current) return;
    setDialog(null);
    current.resolve(result);
  }, []);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeWith(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, closeWith]);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      if (dialogRef.current) {
        dialogRef.current.resolve(false);
      }
      setDialog({
        mode: 'confirm',
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmLabel || 'Confirm',
        cancelLabel: options.cancelLabel || 'Cancel',
        tone: options.tone || 'danger',
        icon: options.icon || (options.tone === 'primary' ? 'info' : 'warning'),
        resolve,
      });
    });
  }, []);

  const alert = useCallback((options: AlertOptions): Promise<void> => {
    return new Promise<void>((resolve) => {
      if (dialogRef.current) {
        dialogRef.current.resolve(false);
      }
      setDialog({
        mode: 'alert',
        title: options.title,
        message: options.message,
        confirmLabel: options.buttonLabel || 'OK',
        tone: options.tone || 'danger',
        icon: options.icon || (options.tone === 'primary' ? 'info' : 'error'),
        resolve: () => resolve(),
      });
    });
  }, []);

  const IconComponent =
    dialog?.icon === 'logout'
      ? LogOut
      : dialog?.icon === 'error'
      ? AlertCircle
      : dialog?.icon === 'info'
      ? Info
      : AlertTriangle;

  const styles = dialog ? TONE_STYLES[dialog.tone] : TONE_STYLES.primary;

  return (
    <ConfirmDialogContext.Provider value={{ confirm, alert }}>
      {children}
      {dialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn"
          onClick={() => closeWith(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl border border-slate-200 relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => closeWith(false)}
              aria-label="Close dialog"
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${styles.badge}`}
              >
                <IconComponent className="w-5 h-5" />
              </div>
              <div className="min-w-0 pr-5">
                <h4
                  id="confirm-dialog-title"
                  className="text-base font-bold text-slate-900 font-['Outfit']"
                >
                  {dialog.title}
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{dialog.message}</p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              {dialog.mode === 'confirm' && (
                <button
                  type="button"
                  onClick={() => closeWith(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl border border-slate-200 transition"
                >
                  {dialog.cancelLabel}
                </button>
              )}
              <button
                type="button"
                autoFocus
                onClick={() => closeWith(true)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold border shadow-xs transition ${styles.button}`}
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmDialogContext.Provider>
  );
};

export function useConfirmDialog(): ConfirmDialogContextType {
  const ctx = useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error('useConfirmDialog must be used within a ConfirmDialogProvider');
  }
  return ctx;
}
