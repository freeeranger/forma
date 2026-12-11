/** The editor's one-line messages, bottom center. Hovering or focusing one keeps it open. */
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useEditor } from "./state";

export function Toast() {
  const toast = useEditor((s) => s.toast);
  const [visible, setVisible] = useState(false);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setVisible(true);
  }, [toast]);
  useEffect(() => {
    if (!toast || !visible || held) return;
    const t = setTimeout(() => setVisible(false), toast.action ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast, visible, held]);
  if (!toast || !visible) return null;
  return (
    <div
      className="toast"
      role="status"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span>{toast.text}</span>
      {toast.action && (
        <button className="toast-action" onClick={() => {
          setVisible(false);
          toast.action!.run();
        }}>{toast.action.label}</button>
      )}
      <button className="toast-close" aria-label="Dismiss" onClick={() => setVisible(false)}><X size={12} /></button>
    </div>
  );
}
