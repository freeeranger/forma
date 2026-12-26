/** At the top of the canvas while agents work: what they're doing, and following them (or not). */
import { Sparkle } from "@/ui/icons";
import { FollowPill } from "../canvas/FollowAI";
import { cn } from "../lib/utils";
import { usePhone } from "../lib/phone";
import { useChat } from "../panels/chat/store";
import { rightShown, useEditor } from "../state/store";

function AgentStatus() {
  const statuses = useEditor((s) => s.agentStatus);
  if (!statuses.length) return null;
  const [first, ...rest] = statuses;
  return (
    // `agent-status`: a test hook.
    <span
      className="agent-status inline-flex h-7 max-w-80 min-w-24 items-center gap-1.5 rounded-full bg-popover px-3 text-xs whitespace-nowrap text-ai shadow-overlay"
      role="status"
      title={statuses.map((s) => `${s.agent}: ${s.label || "working"}`).join("\n")}
    >
      <Sparkle className="pulse size-3 flex-none animate-pulse motion-reduce:animate-none" aria-hidden />
      <span className="truncate">
        <strong className="font-semibold">{first.agent}</strong>
        {first.label ? ` · ${first.label}` : " is working"}
      </span>
      {rest.length > 0 && <span className="text-2xs opacity-80">+{rest.length}</span>}
    </span>
  );
}

export function AgentBar() {
  const working = useEditor((s) => s.agentStatus.length > 0);
  const following = useEditor((s) => s.followAI);
  // With a panel hidden, its header floats in a top corner of the canvas: stay between them, or under them when narrow.
  const corners = useEditor((s) => !s.panels.left || !rightShown(s));
  // On a phone the bar at the bottom says what the chat's AI is doing: here only that the view follows it, or
  // what another agent does.
  const phone = usePhone();
  const own = useChat((s) => s.busy);
  if (!working || (phone && own && !following)) return null;
  return (
    <div
      className={cn(
        "agent-bar pointer-events-none absolute top-2.5 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] min-w-0 -translate-x-1/2 items-center gap-1.5 *:pointer-events-auto",
        corners && !phone && "@min-[900px]:max-w-[calc(100%-36rem)] @max-[900px]:top-14",
      )}
    >
      {!(phone && (own || following)) && <AgentStatus />}
      {/* While following: that it is, with Stop. The toggle itself is in the chat header (and the View menu). */}
      {following && <FollowPill />}
    </div>
  );
}
