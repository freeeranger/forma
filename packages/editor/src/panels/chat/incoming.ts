/** What comes to the message box from the Android app: pictures shared to it, and a message that was spoken. */
import { create } from "zustand";
import { app } from "../../lib/app";

export const useIncoming = create<{ files: File[]; text: string }>(() => ({ files: [], text: "" }));

/** Say a message. It goes in the box, to read over before it's sent. */
export async function speak() {
  const said = await app?.dictate().catch(() => "");
  if (said) useIncoming.setState((s) => ({ text: s.text ? `${s.text} ${said}` : said }));
}
