/**
 * Past conversations on this design (the chat header's History): each named
 * by its first message with when it was last used; open one to carry on, or
 * delete it. "New chat" keeps the previous conversation here.
 */
import { useState } from "react";
import { History, Trash2 } from "@/ui/icons";
import { usePhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { BOTTOM_LIST, BottomHead } from "@/ui/bottom";
import { buttonVariants } from "@/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/ui/popover";
import { useChat } from "../store";

/** "just now", "5 min ago", "3 h ago", "yesterday", "Mar 4". */
export function relativeDate(at: number, now = Date.now()): string {
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const day = (d: number) => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) return `${Math.round(min / 60)} h ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return new Date(at).toLocaleDateString(undefined, { weekday: "long" });
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

const rowFocus =
  "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring";

/** `onOpen`: after switching to a past chat (the message box starts empty). */
export function ChatHistory({ onOpen }: { onOpen?: () => void }) {
  const history = useChat((s) => s.history);
  const [open, setOpen] = useState(false);
  const phone = usePhone();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "chat-history-btn")}
        aria-label="Chat history"
        title="Past chats"
      >
        <History className="size-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="chat-history w-72 gap-1.5 p-1.5">
        {phone ? (
          <BottomHead>
            <PopoverTitle className="text-sm font-semibold">Past chats</PopoverTitle>
          </BottomHead>
        ) : (
          <PopoverTitle className="px-1.5 pt-1 text-xs font-semibold">Past chats</PopoverTitle>
        )}
        {history.length === 0 ? (
          <p className="m-0 px-1.5 pb-1.5 text-xs text-muted-foreground phone:px-4 phone:pb-4">
            No chats on this design yet. Each “New chat” keeps the last one here.
          </p>
        ) : (
          <ul className={cn("m-0 flex max-h-80 list-none flex-col overflow-y-auto p-0 phone:max-h-none", BOTTOM_LIST)}>
            {history.map((c) => (
              <li
                key={c.id}
                className="chat-history-row group/row flex min-w-0 items-center rounded-md hover:bg-muted has-[button:focus-visible]:bg-muted"
              >
                <button
                  type="button"
                  className={cn(
                    "flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md px-1.5 py-1.5 text-left phone:px-2.5 phone:py-2",
                    rowFocus,
                  )}
                  aria-current={c.current || undefined}
                  onClick={() => {
                    useChat.getState().open(c.id);
                    onOpen?.();
                    setOpen(false);
                  }}
                >
                  <span className="w-full truncate text-xs text-foreground phone:text-sm">{c.title}</span>
                  <span className="text-2xs text-muted-foreground phone:text-xs">
                    {c.current ? "Current · " : ""}
                    {c.running ? "Working…" : relativeDate(c.at)}
                  </span>
                </button>
                <button
                  type="button"
                  className={cn(
                    "mr-1 grid size-6 flex-none place-items-center rounded-md text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100 phone:mr-0 phone:size-10",
                    rowFocus,
                  )}
                  aria-label={`Delete “${c.title}”`}
                  title="Delete chat"
                  onClick={() => useChat.getState().remove(c.id)}
                >
                  <Trash2 className="size-3.5 phone:size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
