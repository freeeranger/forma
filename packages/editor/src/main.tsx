import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError, fileId, installBase, type ServerInfo } from "./lib/api";
import { installAppearance } from "./lib/appearance";
import { installClipboard } from "./lib/clipboard";
import { installFonts } from "./lib/fonts";
import { desktop, installDesktop } from "./lib/desktop";
import { installTouch } from "./lib/touch";
import { App } from "./app/App";
import { Dashboard } from "./dashboard/Dashboard";
import { connect } from "./state/doc";
import { startGeometry } from "./state/geometry";
import { useEditor } from "./state/store";
import "./styles/index.css";

const root = createRoot(document.getElementById("root")!);
const render = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>);
/** A full-page message when the editor can't open. */
const BootError = ({ children }: { children: ReactNode }) => (
  <p className="p-6 text-base leading-normal [&_a]:text-primary-text [&_a]:underline [&_a]:underline-offset-2">{children}</p>
);

async function boot() {
  installBase();
  installDesktop();
  installClipboard();
  installAppearance();
  installFonts();
  installTouch();
  // The desktop app's start window.
  if (desktop && !fileId && location.pathname === "/start") {
    const { Start } = await import("./start/Start");
    return render(<Start />);
  }
  const info = await api<ServerInfo>("/api/info", { global: true });
  if (info.mode === "hosted") useEditor.getState().set({ hosted: { publicUrl: info.publicUrl, personal: info.personal, user: info.user } });
  if (info.mode === "hosted" && !fileId) {
    if (!info.user) return location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
    return render(<Dashboard info={info} />);
  }
  if (info.mode === "hosted") {
    // Signed out and no share link for this file: sign in first.
    try {
      await api("/assets");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        if (info.user)
          return render(
            <BootError>
              You don't have access to this file. <a href="/">Your files</a>
            </BootError>,
          );
        return location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
      }
      if (e instanceof ApiError && e.status === 404)
        return render(
          <BootError>
            This file doesn't exist or was deleted. <a href="/">Your files</a>
          </BootError>,
        );
    }
  } else useEditor.getState().set({ features: info.features });
  startGeometry();
  connect();
  render(<App />);
}

boot().catch((e: Error) => render(<BootError>Couldn't start the editor: {e.message}</BootError>));
