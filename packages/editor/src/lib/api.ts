/**
 * Where this editor talks to. Local mode serves one design at "/"; hosted
 * mode serves files at "/d/<id>/". Frames reference images as
 * ../assets/<file>, so the document base is <api>/frames/.
 */

const match = /^\/d\/([\w-]+)/.exec(location.pathname);
/** The file id in hosted mode, else null. */
export const fileId: string | null = match ? match[1] : null;
/** Prefix for this design's routes: "" locally, "/d/<id>" when hosted. */
export const apiBase = fileId ? `/d/${fileId}` : "";

export const apiUrl = (path: string) => `${apiBase}${path}`;
export const wsUrl = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${apiBase}/ws`;
/** Absolute base URL that frame-relative image paths resolve against. */
export const framesBase = () => `${location.origin}${apiBase}/frames/`;

export function installBase() {
  const el = document.createElement("base");
  el.href = framesBase();
  document.head.prepend(el);
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** JSON request to the server; throws ApiError with the server's message. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; global?: boolean } = {}): Promise<T> {
  const res = await fetch(init.global ? path : apiUrl(path), {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: init.body === undefined ? undefined : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "same-origin",
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    // not JSON
  }
  if (!res.ok) throw new ApiError((data as { error?: string })?.error ?? (text || res.statusText), res.status);
  return data as T;
}

/** One person's own server (forma serve --personal): their devices, and the Claude Code on that machine. */
export type Personal = {
  fullAccess: boolean;
  /** On their Tailscale network: the machine's name there, and whether their own devices connect without a code. */
  tailscale: { name: string; open: boolean } | null;
};
export type ServerInfo =
  | { mode: "local"; name: string; mcpUrl: string; user: { id: string; name: string; color: string }; features: Features }
  | {
      mode: "hosted";
      personal: Personal | null;
      publicUrl: string;
      mcpUrl: string;
      allowSignup: boolean;
      user: { id: string; name: string; color: string; email: string; was?: string[] } | null;
    };
export type Features = { chat: boolean; hosted: boolean; figma: boolean };
