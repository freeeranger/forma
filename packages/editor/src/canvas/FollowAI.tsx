/**
 * Follow AI controls: the toggle (top bar while an agent works, chat header,
 * View menu via actions.ts) and the canvas indicator that shows the view is
 * following an agent, with a way to stop. Behavior is in follow.ts.
 */
import { LocateFixed, LocateOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { setFollowAI, useEditor } from "../state/store";
import { Button } from "../ui/button";

const TITLE = "Follow AI: move the view to what the AI is changing";

/** On/off toggle for Follow AI. */
export function FollowToggle({ className }: { className?: string }) {
  const on = useEditor((s) => s.followAI);
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn("text-ai hover:bg-ai-soft hover:text-ai aria-pressed:bg-ai-soft aria-pressed:text-ai", className)}
      aria-pressed={on}
      aria-label="Follow AI"
      title={TITLE}
      onClick={() => setFollowAI(!on)}
    >
      {on ? <LocateFixed /> : <LocateOff />}
    </Button>
  );
}

/** While following and an agent is working: a frame around the canvas in the AI color and a pill to stop. */
export function FollowIndicator() {
  const on = useEditor((s) => s.followAI);
  const paused = useEditor((s) => s.followPaused);
  const working = useEditor((s) => s.agentStatus.length > 0);
  if (!on || !working) return null;
  return (
    <>
      <div
        className={cn("pointer-events-none absolute inset-0 z-20 ring-2 ring-ai/70 ring-inset transition-opacity", paused && "opacity-30")}
        aria-hidden
      />
      {/* `follow-indicator`: a test hook. */}
      <div
        className="follow-indicator absolute top-2.5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-ai py-0.5 pr-0.5 pl-2.5 text-2xs font-medium whitespace-nowrap text-white shadow-overlay dark:bg-violet-700"
        role="status"
      >
        <LocateFixed className="size-3" aria-hidden />
        <span>{paused ? "Following paused while you look around" : "Following AI"}</span>
        <Button
          variant="ghost"
          size="xs"
          className="rounded-full text-white hover:bg-white/15 hover:text-white"
          onClick={() => setFollowAI(false)}
        >
          Stop
        </Button>
      </div>
    </>
  );
}
