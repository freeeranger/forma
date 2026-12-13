/**
 * What the Design tab edits: all sizes, one breakpoint (Tablet, Phone) or one state (Hover,
 * Pressed, Focus). A dot marks the ones the selection has styles for. While one is picked, a
 * tinted bar says what it means and how to get back, and the canvas shows it: the frame at
 * that width, or the layer in that state.
 */
import { Monitor, Smartphone, Tablet, X } from "lucide-react";
import { BREAKPOINTS, clearOverrides, overrideKeys, overrideLabel, STATES, type OverrideKey } from "@design/core";
import { doc, LOCAL, undoManager } from "../../state/doc";
import { useEditor, type StyleTarget } from "../../state/store";
import { isBreakpoint, setStyleTarget } from "../../state/styleTarget";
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
  const withDot = (label: string, k: OverrideKey) => (has.has(k) ? `${label} (has styles)` : label);

  const bp = isBreakpoint(target) ? BREAKPOINTS.find((b) => b.key === target)! : null;
  const state = STATES.find((s) => s.key === target);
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
          value={target === "base" || bp ? target : null}
          options={[
            { value: "base", label: "All sizes", icon: <Icon k="base" dot={false} /> },
            ...BREAKPOINTS.map((b) => ({
              value: b.key as StyleTarget,
              label: withDot(`${b.label}: ${b.max}px and narrower`, b.key),
              icon: <Icon k={b.key} dot={has.has(b.key)} />,
            })),
          ]}
          onChange={setStyleTarget}
        />
        <SelectField
          title="Style a state: how the layer looks on hover, while pressed, or with keyboard focus"
          value={state ? state.key : "none"}
          options={[
            { value: "none", label: "No state" },
            ...STATES.map((s) => ({ value: s.key, label: has.has(s.key) ? `${s.label} •` : s.label })),
          ]}
          onChange={(v) => setStyleTarget(v === "none" ? "base" : (v as StyleTarget))}
        />
      </div>
      {target !== "base" && (
        <div
          className={cn("target-note flex items-center gap-1.5 rounded-md bg-primary-soft py-1 pr-1 pl-2 text-2xs text-primary-text")}
          role="status"
        >
          <span className="min-w-0 flex-1">
            <strong className="font-semibold">{overrideLabel(target as OverrideKey)}</strong>
            {bp
              ? ` · edits apply at ${bp.max}px and narrower`
              : ` · edits apply ${state!.key === "hover" ? "while the pointer is over it" : state!.key === "active" ? "while it's pressed" : "with keyboard focus"}`}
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
