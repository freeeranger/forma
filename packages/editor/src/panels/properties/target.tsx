/**
 * What the Design tab edits: all sizes or one breakpoint (Tablet, Phone), and optionally a
 * state at that size (Hover, Pressed, Focus; Phone · Hover is `phone-hover`). A dot marks the
 * ones the selection has styles for. While one is picked, a
 * tinted bar says what it means and how to get back, and the canvas shows it: the frame at
 * that width, or the layer in that state.
 */
import { Monitor, Smartphone, Tablet, X } from "@/ui/icons";
import {
  BREAKPOINTS,
  clearOverrides,
  joinOverrideKey,
  overrideKeys,
  overrideLabel,
  STATES,
  type OverrideKey,
  type StateKey,
} from "@design/core";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { useEditor } from "../../state/store";
import { breakpointPart, setStyleTarget, statePart, withParts } from "../../state/styleTarget";
import { Button } from "@/ui/button";
import { cn } from "@/lib/utils";
import { Segmented, SelectField } from "./controls";
import { useChanges, layerTopics } from "../../state/changes";

const ICONS = { base: Monitor, tablet: Tablet, phone: Smartphone } as const;

function Icon({ k, dot }: { k: "base" | "tablet" | "phone"; dot: boolean }) {
  const I = ICONS[k];
  return (
    <span className="relative grid place-items-center">
      <I size={14} />
      {dot && <span className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-primary ring-2 ring-muted" aria-hidden />}
    </span>
  );
}

export function TargetBar({ ids }: { ids: string[] }) {
  useChanges(layerTopics(ids));
  const target = useEditor((s) => s.styleTarget);
  const has = new Set<OverrideKey>(ids.flatMap((id) => overrideKeys(doc, id)));
  // A size has styles when it does, or a state at that size does.
  const sizeHas = (b: OverrideKey) => [...has].some((k) => k === b || k.startsWith(`${b}-`));
  const withDot = (label: string, on: boolean) => (on ? `${label} (has styles)` : label);

  const bp = BREAKPOINTS.find((b) => b.key === breakpointPart(target)) ?? null;
  const state = STATES.find((s) => s.key === statePart(target)) ?? null;
  const STATE_NOTE = { hover: "while the pointer is over it", active: "while it's pressed", focus: "with keyboard focus" };
  const STATE_SHORT = { hover: "on hover", active: "while pressed", focus: "on focus" };
  const clear = () => {
    if (target === "base") return;
    clearOverrides(doc, ids, target as OverrideKey, LOCAL);
    undoManager.stopCapturing();
  };

  return (
    <div className="target-bar flex flex-col gap-1.5 border-b px-3 py-2">
      <div className="grid grid-cols-[minmax(0,1fr)_104px] gap-1.5">
        <Segmented
          label="Edit styles for"
          value={bp?.key ?? "base"}
          options={[
            { value: "base", label: "All sizes", icon: <Icon k="base" dot={false} /> },
            ...BREAKPOINTS.map((b) => ({
              value: b.key as "tablet" | "phone",
              label: withDot(`${b.label}: ${b.max}px and narrower`, sizeHas(b.key)),
              icon: <Icon k={b.key} dot={sizeHas(b.key)} />,
            })),
          ]}
          onChange={(v) => setStyleTarget(withParts(target, { breakpoint: v === "base" ? null : v }))}
        />
        <SelectField
          title="Style a state: how the layer looks on hover, while pressed, or with keyboard focus"
          value={state ? state.key : "none"}
          options={[
            { value: "none", label: "No state" },
            ...STATES.map((s) => ({ value: s.key, label: has.has(joinOverrideKey(bp?.key ?? null, s.key)!) ? `${s.label} •` : s.label })),
          ]}
          onChange={(v) => setStyleTarget(withParts(target, { state: v === "none" ? null : (v as StateKey) }))}
        />
      </div>
      {target !== "base" && (
        <div
          className={cn("target-note flex items-center gap-1.5 rounded-md bg-primary-soft py-1 pr-1 pl-2 text-2xs text-primary-text")}
          role="status"
        >
          <span className="min-w-0 flex-1">
            <strong className="font-semibold">{overrideLabel(target as OverrideKey)}</strong>
            {state && bp
              ? ` · edits apply ${STATE_SHORT[state.key]} at ≤${bp.max}px`
              : ` · edits apply ${state ? STATE_NOTE[state.key] : `at ${bp!.max}px and narrower`}`}
          </span>
          {has.has(target as OverrideKey) && (
            <Button variant="ghost" size="xs" className="h-5 px-1.5 text-2xs text-primary-text hover:bg-primary/10" onClick={clear}>
              Reset
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-5 text-primary-text hover:bg-primary/10"
            aria-label="Back to all sizes"
            title="Back to all sizes"
            onClick={() => setStyleTarget("base")}
          >
            <X className="size-3" />
          </Button>
        </div>
      )}
    </div>
  );
}
