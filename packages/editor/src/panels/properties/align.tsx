/**
 * The align row at the top of the Design tab (where Figma has it): align
 * left / center / right / top / middle / bottom, then distribute spacing.
 * A button that can't act stays focusable and says why in its tooltip
 * (aria-disabled), e.g. a layer in auto layout along its direction.
 */
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
} from "lucide-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { ACTIONS } from "../../commands/actions";
import { align, distribute, planAlign, planDistribute, type AlignKind, type Axis } from "../../canvas/align";
import { withKeys } from "../../commands/keys";

type Btn = { id: string; icon: ComponentType<{ className?: string }>; plan: () => { reason?: string }; run: () => void };
const alignBtn = (id: string, kind: AlignKind, icon: Btn["icon"]): Btn => ({
  id,
  icon,
  plan: () => planAlign(kind),
  run: () => align(kind),
});
const distBtn = (id: string, axis: Axis, icon: Btn["icon"]): Btn => ({
  id,
  icon,
  plan: () => planDistribute(axis),
  run: () => distribute(axis),
});

const GROUPS: Btn[][] = [
  [
    alignBtn("align.left", "left", AlignStartVertical),
    alignBtn("align.hcenter", "hcenter", AlignCenterVertical),
    alignBtn("align.right", "right", AlignEndVertical),
  ],
  [
    alignBtn("align.top", "top", AlignStartHorizontal),
    alignBtn("align.vcenter", "vcenter", AlignCenterHorizontal),
    alignBtn("align.bottom", "bottom", AlignEndHorizontal),
  ],
  [distBtn("align.distributeX", "x", AlignHorizontalSpaceAround), distBtn("align.distributeY", "y", AlignVerticalSpaceAround)],
];

/** Re-rendered by the Design tab on every selection or document change, so the reasons stay current. */
export function AlignRow() {
  return (
    // `align-row`: a test hook.
    <div className="align-row flex items-center justify-between gap-1 border-b px-2 py-1.5" role="group" aria-label="Align">
      {GROUPS.map((group, i) => (
        <div key={i} className={cn("flex", i > 0 && "border-l pl-1")}>
          {group.map((b) => {
            const a = ACTIONS.find((x) => x.id === b.id)!;
            const reason = b.plan().reason;
            return (
              <Button
                key={b.id}
                variant="ghost"
                size="icon-sm"
                className="[&_svg:not([class*='size-'])]:size-3.5 aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
                aria-label={a.label}
                aria-disabled={reason ? true : undefined}
                title={reason ? `${a.label}. ${reason}` : withKeys(a.label, a.keys)}
                onClick={() => !reason && b.run()}
              >
                <b.icon />
              </Button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
