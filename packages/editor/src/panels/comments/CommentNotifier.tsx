/**
 * Renders nothing: while mounted, it watches comments for this viewer
 * (unread state, reply toasts with View, the unread count in a hidden tab's
 * title). Mount it once, in App; extra mounts share one watcher.
 */
import { useEffect } from "react";
import { startNotifier } from "./unread";

export function CommentNotifier() {
  useEffect(() => startNotifier(), []);
  return null;
}
