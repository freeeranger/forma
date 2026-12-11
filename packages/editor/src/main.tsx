import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError, fileId, installBase, type ServerInfo } from "./api";
import { App } from "./App";
import { Dashboard } from "./dashboard/Dashboard";
import { connect } from "./doc";
import { useEditor } from "./state";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const render = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>);

async function boot() {
  installBase();
  const info = await api<ServerInfo>("/api/info", { global: true });
  if (info.mode === "hosted") useEditor.getState().set({ hosted: { publicUrl: info.publicUrl, user: info.user } });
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
        if (info.user) return render(<p className="boot-error">You don't have access to this file. <a href="/">Your files</a></p>);
        return location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
      }
      if (e instanceof ApiError && e.status === 404) return render(<p className="boot-error">This file doesn't exist or was deleted. <a href="/">Your files</a></p>);
    }
  } else useEditor.getState().set({ features: info.features });
  connect();
  render(<App />);
}

boot().catch((e: Error) => render(<p className="boot-error">Couldn't start the editor: {e.message}</p>));
