/** Who you are to the design, and how names are shown. */
import type { ServerInfo } from "../lib/api";
import { api } from "../lib/api";
import { useEditor } from "./store";

/** Is this the name on something of yours? On your own server you can change it; what you wrote before stays yours. */
export function isMe(name: string): boolean {
  const { me, hosted } = useEditor.getState();
  return name === me?.user.name || !!hosted?.user?.was?.includes(name);
}

/** A name as it's shown: on your own server you're "You". */
export const shownName = (name: string) => (useEditor.getState().hosted?.personal && isMe(name) ? "You" : name);

/** After changing your name in Settings. */
export async function refreshMe() {
  const { user } = await api<ServerInfo>("/api/info", { global: true });
  if (!user) return;
  const { me, hosted, set } = useEditor.getState();
  set({
    ...(me ? { me: { ...me, user: { ...me.user, name: user.name } } } : {}),
    ...(hosted && "email" in user ? { hosted: { ...hosted, user } } : {}),
  });
}
