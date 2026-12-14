/** At the top of the canvas while agents work: what they're doing, and following them (or not). */
import { Sparkles } from "lucide-react";
import { FollowPill, FollowToggle } from "../canvas/FollowAI";
import { cn } from "../lib/utils";
import { useEditor } from "../state/store";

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
      <Sparkles className="pulse size-3 flex-none animate-pulse motion-reduce:animate-none" aria-hidden />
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
  const chatOpen = useEditor((s) => s.chatOpen);
  // With a panel hidden, its header floats in a top corner of the canvas: stay between them, or under them when narrow.
  const corners = useEditor((s) => !s.panels.left || (!s.panels.right && !s.commentsOpen));
  if (!working) return null;
  return (
    <div
      className={cn(
        "agent-bar pointer-events-none absolute top-2.5 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] min-w-0 -translate-x-1/2 items-center gap-1.5 *:pointer-events-auto",
        corners && "@min-[900px]:max-w-[calc(100%-36rem)] @max-[900px]:top-14",
      )}
    >
      <AgentStatus />
      {/* Follow AI is offered where agents show up: here while one works, and in the chat. */}
      {following ? <FollowPill /> : !chatOpen && <FollowToggle className="flex-none rounded-full bg-popover shadow-overlay" />}
    </div>
  );
}
