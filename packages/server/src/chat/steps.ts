/**
 * Tool calls in plain words for the chat transcript ("Drew Landing",
 * "Searched for “Start free”", "Read the brief"), the same for every
 * provider. Each step has a running, a finished and a failed wording, and
 * says whether it only looked (looking steps stay quiet in the transcript)
 * or changed the design.
 */
import type * as Y from "yjs";
import { attrsOf, getNode, listPages, textContent } from "@design/core";
import { findTool } from "../tools";

export type Step = {
  /** Finished: "Drew Landing". */
  title: string;
  /** Under way: "Drawing Landing". */
  doing: string;
  /** Failed: "Couldn't draw Landing". */
  failed: string;
  /** Only looked (read, searched, reviewed): nothing in the design changed. */
  look: boolean;
};

/** A verb in its three forms: under way, done, and the bare form for "Couldn't …". */
type Verb = [doing: string, done: string, base: string];

const V = {
  look: ["Looking at", "Looked at", "look at"],
  read: ["Reading", "Read", "read"],
  search: ["Searching for", "Searched for", "search for"],
  review: ["Reviewing", "Reviewed", "review"],
  draw: ["Drawing", "Drew", "draw"],
  add: ["Adding", "Added", "add"],
  replace: ["Replacing", "Replaced", "replace"],
  change: ["Changing", "Changed", "change"],
  move: ["Moving", "Moved", "move"],
  hide: ["Hiding", "Hid", "hide"],
  rename: ["Renaming", "Renamed", "rename"],
  delete: ["Deleting", "Deleted", "delete"],
  duplicate: ["Duplicating", "Duplicated", "duplicate"],
  rebrand: ["Re-branding", "Re-branded", "re-brand"],
  make: ["Making", "Made", "make"],
  write: ["Writing", "Wrote", "write"],
  save: ["Saving", "Saved", "save"],
  restore: ["Restoring", "Restored", "restore"],
  undo: ["Undoing", "Undid", "undo"],
  show: ["Showing you", "Showed you", "show you"],
  reply: ["Replying to", "Replied to", "reply to"],
  leave: ["Leaving", "Left", "leave"],
  capture: ["Capturing", "Captured", "capture"],
  import: ["Importing", "Imported", "import"],
  export: ["Exporting", "Exported", "export"],
  open: ["Opening", "Opened", "open"],
  create: ["Creating", "Created", "create"],
  note: ["Noting", "Noted", "note"],
  finish: ["Finishing", "Finished", "finish"],
  keep: ["Keeping", "Kept", "keep"],
  discard: ["Dropping", "Dropped", "drop"],
  combine: ["Combining", "Combined", "combine"],
  flatten: ["Flattening", "Flattened", "flatten"],
  outline: ["Outlining", "Outlined", "outline"],
  divide: ["Dividing", "Divided", "divide"],
  mask: ["Masking with", "Masked with", "mask with"],
  release: ["Releasing", "Released", "release"],
  ungroup: ["Ungrouping", "Ungrouped", "ungroup"],
} satisfies Record<string, Verb>;

const step = (verb: Verb, what: string, look: boolean): Step => {
  const tail = what ? ` ${what}` : "";
  return { doing: `${verb[0]}${tail}`, title: `${verb[1]}${tail}`, failed: `Couldn't ${verb[2]}${tail}`, look };
};

const clip = (s: string, n = 32) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const quote = (s: string) => `“${clip(s.replace(/\s+/g, " ").trim())}”`;
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** A layer as a person would name it: its name, else its text, else nothing. */
function nameOf(doc: Y.Doc | undefined, id: unknown): string | null {
  if (!doc || typeof id !== "string") return null;
  const n = getNode(doc, id);
  if (!n) return null;
  const name = attrsOf(n)?.get("data-name");
  if (name) return clip(name);
  const text = textContent(doc, id, 32);
  return text ? quote(text) : null;
}

/** "CTA", "CTA and Headline", or "3 layers" (names only when they're few and all known). */
function layers(doc: Y.Doc | undefined, ids: unknown[], what = "layer"): string {
  const unique = [...new Set(ids)];
  const names = unique.map((id) => nameOf(doc, id));
  if (unique.length === 1 && names[0]) return names[0];
  if (unique.length === 2 && names[0] && names[1]) return `${names[0]} and ${names[1]}`;
  return plural(unique.length, what);
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** The names of the top-level elements in a piece of HTML (each one a frame or a layer to add). */
export function topLevelNames(html: string): { count: number; names: string[] } {
  const names: string[] = [];
  let depth = 0;
  let count = 0;
  for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    const [, close, tag, attrs, self] = m;
    if (close) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) {
      count++;
      const name = /\bdata-name\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs);
      if (name) names.push(clip(name[1] ?? name[2]));
    }
    if (!self && !VOID.has(tag.toLowerCase())) depth++;
  }
  return { count, names };
}

/** What a draw call makes: "Landing", "Landing and Pricing", "3 frames". */
function drawn(html: string, what: string): string {
  const { count, names } = topLevelNames(html);
  if (count <= 1) return names[0] ?? `a ${what}`;
  if (count === 2 && names.length === 2) return `${names[0]} and ${names[1]}`;
  return plural(count, what);
}

type Change = Record<string, unknown> & { id?: unknown };
const MOVE_KEYS = new Set(["id", "x", "y", "parent", "index", "page"]);

function editStep(doc: Y.Doc | undefined, a: Record<string, unknown>): Step {
  const changes = (Array.isArray(a.changes) ? a.changes : []).filter((c): c is Change => !!c && typeof c === "object");
  const swap = a.swap && typeof a.swap === "object" ? (a.swap as Record<string, unknown>) : null;
  if (!changes.length && swap) {
    const kinds = ["colors", "fonts", "radii"]
      .filter((k) => swap[k] && typeof swap[k] === "object")
      .map((k) => (k === "radii" ? "corners" : k));
    const where = typeof swap.within === "string" ? nameOf(doc, swap.within) : null;
    return step(V.rebrand, `${kinds.length ? kinds.join(" and ") : "styles"}${where ? ` in ${where}` : ""}`, false);
  }
  const ids = changes.map((c) => c.id);
  const what = layers(doc, ids);
  const only = (test: (c: Change) => boolean) => changes.length > 0 && changes.every(test);
  if (only((c) => Object.keys(c).every((k) => MOVE_KEYS.has(k)))) return step(V.move, what, false);
  if (only((c) => c.visible === false && Object.keys(c).every((k) => k === "id" || k === "visible"))) return step(V.hide, what, false);
  if (changes.length === 1 && Object.keys(changes[0]).every((k) => k === "id" || k === "name") && typeof changes[0].name === "string") {
    const before = nameOf(doc, changes[0].id);
    return step(V.rename, `${before ?? "a layer"} to ${quote(changes[0].name)}`, false);
  }
  return step(V.change, what, false);
}

/** The step for one tool call. `doc` (when given) names the layers it's about. */
export function describeStep(name: string, input: unknown, doc?: Y.Doc): Step {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof a[k] === "string" && a[k] ? (a[k] as string) : "");
  const ids = Array.isArray(a.ids) ? a.ids : [];
  const layer = (k = "id") => nameOf(doc, a[k]);
  switch (name) {
    case "outline":
      return step(V.look, a.id ? (layer() ?? "a layer") : a.page ? "a page" : "the page", true);
    case "search": {
      const style = a.style && typeof a.style === "object" ? (a.style as Record<string, unknown>) : {};
      const attr = a.attr && typeof a.attr === "object" ? (a.attr as Record<string, unknown>) : {};
      const ref = str("references");
      const q =
        str("query") ||
        (typeof style.value === "string" ? style.value : "") ||
        (typeof attr.value === "string" ? attr.value : "") ||
        (ref ? `#${ref.replace(/^#/, "")}` : "");
      const kind = str("kind");
      return step(
        V.search,
        q
          ? quote(q)
          : kind
            ? `${kind === "container" ? "container" : kind}s`
            : typeof style.property === "string"
              ? style.property
              : "layers",
        true,
      );
    }
    case "read":
      return step(V.read, `the code of ${layer() ?? "a layer"}`, true);
    case "inspect":
      return step(V.review, layer() ?? "the design", true);
    case "render":
      return step(V.look, layer() ?? "the design", true);
    case "shape": {
      const act = str("action");
      const what = layers(doc, ids);
      if (["union", "subtract", "intersect", "exclude"].includes(act)) return step(V.combine, `${what} (${act})`, false);
      if (act === "flatten") return step(V.flatten, what, false);
      if (act === "outline_stroke") return step(V.outline, `the stroke of ${what}`, false);
      if (act === "outline_text") return step(V.outline, what, false);
      if (act === "divide") return step(V.divide, what, false);
      if (act === "mask") return step(V.mask, nameOf(doc, ids[0]) ?? "a layer", false);
      if (act === "release") return step(V.release, `the mask ${what}`, false);
      return step(V.ungroup, what, false);
    }
    case "selection":
      return step(V.look, "your selection", true);
    case "guide":
      return step(V.read, str("topic") ? `the ${clip(str("topic"), 24)} guide` : "the guide", true);
    case "components":
      return step(V.look, "the components", true);
    case "tokens":
      return step(V.look, "the variables", true);
    case "brief":
      return step(V.read, "the brief", true);
    case "pages":
      return step(V.look, "the pages", true);
    case "comments":
      return step(V.read, "the comments", true);
    case "find_images":
      return step(V.search, str("query") ? `photos of ${quote(str("query"))}` : "photos", true);
    case "find_icons":
      return step(V.search, str("query") ? `${quote(str("query"))} icons` : "icons", true);
    case "find_fonts":
      return step(V.search, str("query") ? `the font ${quote(str("query"))}` : "fonts", true);
    case "assets":
      return step(V.look, "the design's images", true);
    case "versions":
      return step(V.look, "the versions", true);
    case "export_code":
      return step(V.export, `the code of ${layer() ?? "a layer"}`, true);
    case "list_files":
      return step(V.look, "your files", true);
    case "show":
      return step(V.show, layers(doc, ids), true);
    case "report_gap":
      return step(V.note, "a missing feature", true);
    case "finish":
      return step(V.finish, "", true);

    case "draw": {
      const html = str("html");
      if (a.replace) return step(V.replace, layer("replace") ?? "a layer", false);
      if (a.parent) {
        const parent = layer("parent");
        return step(V.add, `${drawn(html, "layer")}${parent ? ` to ${parent}` : ""}`, false);
      }
      return step(V.draw, drawn(html, "frame"), false);
    }
    case "edit":
      return editStep(doc, a);
    case "remove":
      return step(V.delete, layers(doc, ids), false);
    case "duplicate": {
      const n = typeof a.count === "number" && a.count > 1 ? ` ×${a.count}` : "";
      return step(V.duplicate, `${layers(doc, ids)}${n}`, false);
    }
    case "variations": {
      if (a.keep) return step(V.keep, layer("keep") ?? "an option", false);
      if (a.discard) return step(V.discard, `the options of ${layer("discard") ?? "a layer"}`, false);
      const n = typeof a.count === "number" ? a.count : 3;
      return step(V.make, `${plural(n, "option")} of ${layer() ?? "a layer"}`, false);
    }
    case "make_component":
      return step(V.make, `${layer() ?? "a layer"} a component`, false);
    case "set_tokens": {
      const set = Array.isArray(a.set) ? a.set : [];
      const removed = Array.isArray(a.remove) ? a.remove : [];
      if (typeof a.css === "string") return step(V.change, "the variables", false);
      const names = [...set.map((t) => (t as { name?: unknown })?.name), ...removed].filter((n): n is string => typeof n === "string");
      if (names.length === 1) return step(removed.length ? V.delete : V.change, `the variable ${names[0].replace(/^--/, "")}`, false);
      return step(V.change, plural(names.length, "variable"), false);
    }
    case "set_brief":
      return step(V.write, "the brief", false);
    case "edit_pages": {
      const created = Array.isArray(a.create) ? a.create.filter((n): n is string => typeof n === "string") : [];
      const removed = Array.isArray(a.remove) ? a.remove : [];
      if (created.length === 1) return step(V.add, `the page ${quote(created[0])}`, false);
      if (created.length > 1) return step(V.add, plural(created.length, "page"), false);
      if (removed.length) {
        const page = doc && removed.length === 1 ? listPages(doc).find((p) => p.id === removed[0])?.name : undefined;
        return step(V.delete, page ? `the page ${quote(page)}` : plural(removed.length, "page"), false);
      }
      return step(V.rename, Array.isArray(a.rename) && a.rename.length > 1 ? plural(a.rename.length, "page") : "a page", false);
    }
    case "reply":
      return step(V.reply, "a comment", false);
    case "comment":
      return step(V.leave, "a comment", false);
    case "add_image":
      return step(V.save, "an image", false);
    case "save_version":
      return step(V.save, str("name") ? `the version ${quote(str("name"))}` : "a version", false);
    case "restore_version":
      return step(V.restore, "a version", false);
    case "undo":
      return step(a.redo ? ["Redoing", "Redid", "redo"] : V.undo, "its last change", false);
    case "capture_url": {
      let host = str("url");
      try {
        host = new URL(host).host;
      } catch {
        // not a full URL: show it as given
      }
      return step(V.capture, host ? clip(host) : "a web page", false);
    }
    case "import_figma":
      return step(V.import, "a Figma file", false);
    case "open_file":
      return step(V.open, "a file", true);
    case "create_file":
      return step(V.create, str("name") ? `the file ${quote(str("name"))}` : "a file", false);
  }
  // A tool this list doesn't know yet: its own title, as a step.
  const tool = findTool(name);
  const title = tool?.title ?? name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  const what = str("name") || (ids.length ? layers(doc, ids) : "") || (a.id ? (layer() ?? "") : "");
  const full = what ? `${title}: ${what}` : title;
  return { title: full, doing: full, failed: `${full} (failed)`, look: !!tool?.readOnly };
}

// ---------- Claude Code's own tools (full access) ----------

const fileName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return clip(url);
  }
};
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const CV = {
  run: ["Running", "Ran", "run"],
  edit: ["Editing", "Edited", "edit"],
  fetch: ["Fetching", "Fetched", "fetch"],
  web: ["Searching the web for", "Searched the web for", "search the web for"],
  task: ["Asking a subagent to", "Asked a subagent to", "ask a subagent to"],
  use: ["Using", "Used", "use"],
  update: ["Updating", "Updated", "update"],
} satisfies Record<string, Verb>;

/** An MCP tool's name, "mcp__server__tool", as "tool (server)". */
function mcpName(name: string): string | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? `${m[2].replace(/_/g, " ")} (${m[1]})` : null;
}

/** A step for one of Claude Code's own tools (Bash, Read, Edit…) or another MCP server's. */
export function claudeToolStep(name: string, input: unknown): Step {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
  const path = str("file_path") || str("notebook_path") || str("path");
  switch (name) {
    case "Bash":
      return step(CV.run, quote(str("command")), false);
    case "Read":
      return step(V.read, fileName(path), true);
    case "Write":
      return step(V.write, fileName(path), false);
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return step(CV.edit, fileName(path), false);
    case "Glob":
    case "Grep":
      return step(V.search, quote(str("pattern")), true);
    case "WebFetch":
      return step(CV.fetch, hostOf(str("url")), true);
    case "WebSearch":
      return step(CV.web, quote(str("query")), true);
    case "Task":
    case "Agent":
      return step(CV.task, lower(clip(str("description") || "help", 48)), false);
    case "TodoWrite":
      return step(CV.update, "the to-do list", true);
    case "Skill":
      return step(CV.use, `the ${str("skill") || str("command") || "a"} skill`, true);
  }
  return step(CV.use, mcpName(name) ?? name, false);
}

/** What the chat asks before Claude Code uses a tool: the question, and what exactly (a command, a path, a URL). */
export function permissionQuestion(name: string, input: unknown): { title: string; detail: string } {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const str = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
  const path = str("file_path") || str("notebook_path") || str("path");
  const json = () => {
    const s = JSON.stringify(input ?? {}, null, 2);
    return s.length > 600 ? `${s.slice(0, 599)}…` : s;
  };
  switch (name) {
    case "Bash":
      return { title: "Run this command?", detail: str("command") };
    case "Write":
      return { title: `Write ${fileName(path)}?`, detail: path };
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return { title: `Edit ${fileName(path)}?`, detail: path };
    case "Read":
    case "Glob":
    case "Grep":
      return { title: "Read outside the working folder?", detail: path || str("pattern") };
    case "WebFetch":
      return { title: `Open ${hostOf(str("url"))}?`, detail: str("url") };
    case "WebSearch":
      return { title: "Search the web?", detail: str("query") };
  }
  const mcp = mcpName(name);
  return { title: `Use ${mcp ?? name}?`, detail: json() };
}
