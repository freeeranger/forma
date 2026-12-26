/** The editor's side of the Android app: what it sends here, what it's told, and its Back button. */
import { useEffect } from "react";
import { app, fromAppFile, onBack } from "../lib/app";
import { closeMenu } from "../ui/Menu";
import { stopTextEdit } from "../canvas/textEdit";
import { useIncoming } from "../panels/chat/incoming";
import { useChat } from "../panels/chat/store";
import { useEditor } from "../state/store";

/** Back closes what's open, the last thing first, before it leaves the design. (Dialogs do their own.) */
function back(): boolean {
  const s = useEditor.getState();
  if (closeMenu()) return true;
  if (s.editing) stopTextEdit();
  else if (s.chatOpen) s.set({ chatOpen: false });
  else if (s.activeComment || s.draftComment) s.set({ activeComment: null, draftComment: null, commentsOpen: s.commentsOpen });
  else if (s.commentsOpen) s.set({ commentsOpen: false });
  else if (s.layersOpen) s.set({ layersOpen: false });
  else if (s.selection.length) s.select(null);
  else return false;
  return true;
}

export function useApp() {
  useEffect(() => {
    if (!app) return;
    const app_ = app;
    const off = [
      onBack(back),
      app.on("attach", ({ files }) => {
        useIncoming.setState({ files: files.map(fromAppFile) });
        useEditor.getState().set({ chatOpen: true });
      }),
      app.on("chat", ({ id }) => {
        if (useChat.getState().chatId !== id) useChat.getState().open(id);
        useEditor.getState().set({ chatOpen: true });
      }),
    ];
    // A reply under way: the app says when it's done, if you're somewhere else by then.
    const watch = () => {
      const { busy, chatId } = useChat.getState();
      if (busy) app_.watchChat(chatId, useEditor.getState().server?.name ?? "");
    };
    off.push(useChat.subscribe((s, prev) => (s.busy !== prev.busy || s.chatId !== prev.chatId) && watch()));
    watch();
    app.ready("design");
    return () => {
      for (const fn of off) fn();
    };
  }, []);
}
