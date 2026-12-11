/** Panel tabs: one tab stop, arrow keys (and Home/End) move between tabs, as in the ARIA tabs pattern. */
import type { KeyboardEvent, ReactNode } from "react";

export function Tabs<T extends string>({ id, label, tabs, value, onChange, end }: {
  id: string;
  label: string;
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
  /** Extra controls at the end of the tab row (e.g. "hide panel"). */
  end?: ReactNode;
}) {
  const onKeyDown = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === value);
    const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (j === null) return;
    e.preventDefault();
    e.stopPropagation();
    const next = tabs[(j + tabs.length) % tabs.length];
    onChange(next.id);
    requestAnimationFrame(() => document.getElementById(`${id}-tab-${next.id}`)?.focus());
  };
  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} className="tab-list" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`${id}-tab-${t.id}`}
            role="tab"
            aria-selected={value === t.id}
            aria-controls={`${id}-panel`}
            tabIndex={value === t.id ? 0 : -1}
            className={"tab" + (value === t.id ? " is-active" : "")}
            onClick={() => onChange(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {end && <span className="tabs-end">{end}</span>}
    </div>
  );
}

/** The selected tab's content. A hidden heading names it, so section headings inside (h3) sit under an h2. */
export function TabPanel({ id, value, title, children }: { id: string; value: string; title: string; children: ReactNode }) {
  return (
    <div className="tab-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${value}`}>
      <h2 className="sr-only">{title}</h2>
      {children}
    </div>
  );
}
