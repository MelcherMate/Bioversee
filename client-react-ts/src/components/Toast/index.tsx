import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import "./Toast.css";

export type ToastTone = "info" | "success" | "warning" | "error";

export type ToastActions = {
  acceptLabel?: string;
  declineLabel?: string;
  onAccept?: () => void;
  onDecline?: () => void;
};

export type ToastItem = ToastActions & {
  id: string;
  tone: ToastTone;
  title: string;
  detail?: string;
};

type ToastStackProps = {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
};

const AUTO_MS = 3800;

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div className="bv-toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function ToastCard({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const { t } = useTranslation();
  const interactive = Boolean(toast.onAccept || toast.onDecline);

  useEffect(() => {
    if (toast.tone === "info" || interactive) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), AUTO_MS);
    return () => window.clearTimeout(timer);
  }, [interactive, toast.id, toast.tone, onDismiss]);

  const handleAccept = () => {
    onDismiss(toast.id);
    toast.onAccept?.();
  };

  const handleDecline = () => {
    onDismiss(toast.id);
    toast.onDecline?.();
  };

  return (
    <div
      className={`bv-toast bv-toast--${toast.tone}${interactive ? " is-interactive" : ""}`}
    >
      <div className="bv-toast__body">
        <p className="bv-toast__title">{toast.title}</p>
        {toast.detail ? <p className="bv-toast__detail">{toast.detail}</p> : null}
        {interactive ? (
          <div className="bv-toast__actions">
            {toast.onAccept ? (
              <button
                type="button"
                className="bv-toast__btn bv-toast__btn--accept"
                onClick={handleAccept}
              >
                {toast.acceptLabel || t("piping.toastAccept")}
              </button>
            ) : null}
            <button
              type="button"
              className="bv-toast__btn bv-toast__btn--decline"
              onClick={handleDecline}
            >
              {toast.declineLabel || t("piping.toastDecline")}
            </button>
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className="bv-toast__dismiss"
        onClick={() => onDismiss(toast.id)}
        aria-label={t("common.dismiss")}
      >
        ×
      </button>
      {toast.tone !== "info" && !interactive ? (
        <span className="bv-toast__timer" />
      ) : null}
    </div>
  );
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (
      tone: ToastTone,
      title: string,
      detail?: string,
      actions?: ToastActions
    ) => {
      const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      setToasts((current) => [
        ...current,
        { id, tone, title, detail, ...actions },
      ]);
      return id;
    },
    []
  );

  const replace = useCallback(
    (id: string, tone: ToastTone, title: string, detail?: string) => {
      setToasts((current) =>
        current.map((toast) =>
          toast.id === id ? { ...toast, tone, title, detail } : toast
        )
      );
    },
    []
  );

  return { toasts, push, replace, dismiss };
}
