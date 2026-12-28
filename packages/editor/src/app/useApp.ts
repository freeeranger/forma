/** The editor's side of the Android app: what it sends here, what it's told, and its Back button. */
import { useEffect } from "react";
import { app, fromAppFile } from "../lib/app";
import { type Back, onBack } from "../lib/back";
import { stopTextEdit } from "../canvas/textEdit";
import { useIncoming } from "../panels/chat/incoming";
import { useChat } from "../panels/chat/store";
import { canEdit, useEditor } from "../state/store";

/** What Back closes before it leaves the design, the last thing first. (Menus, dialogs and a phone's sheets do their own.) */
function back(): Back | null {
  const s = useEditor.getState();
  const set = (p: Parameters<typeof s.set>[0]): Back => ({ go: () => s.set(p) });
  if (s.editing) return { go: stopTextEdit };
  if (s.chatOpen) return set({ chatOpen: false });
  if (s.activeComment || s.draftComment) return set({ activeComment: null, draftComment: null });
  if (s.commentsOpen) return set({ commentsOpen: false });
  if (s.layersOpen) return set({ layersOpen: false });
  return s.selection.length ? { go: () => s.select(null) } : null;
}

export function useApp() {
  useEffect(() => {
    if (!app) return;
    const app_ = app;
    const off = [
      onBack(back, true),
      app.on("attach", ({ files }) => {
        useIncoming.setState({ files: files.map(fromAppFile) });
        useEditor.getState().set({ chatOpen: true });
      }),
      // A link is a page to import; other words are for the AI.
      app.on("text", ({ text }) => {
        const s = useEditor.getState();
        const url = /\bhttps?:\/\/\S+/i.exec(text)?.[0].replace(/[).,;:!?\]}'"»”]+$/, "");
        if (url && canEdit()) return s.set({ dialog: "import", importFrom: "url", importUrl: url });
        useIncoming.setState({ text });
        s.set({ chatOpen: true });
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
