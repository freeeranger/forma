/**
 * Changes made by AI agents (MCP clients, the built-in chat, plugins acting
 * for an agent) carry an AgentOrigin. That gives two things:
 *
 * - Activity: which layers an agent just touched, so editors can highlight them.
 * - History: a separate undo stack for agent changes, so a person can undo
 *   "the agent's last change" without touching their own edits.
 *
 * One MCP tool call is one step; a chat turn (many tool calls) is one step.
 */
import { EventEmitter } from "node:events";
import * as Y from "yjs";
import { framesOf, nodesOf, pagesOf, tokensOf, type YNode } from "@design/core";

export class AgentOrigin {
  constructor(
    /** Who: "Claude Code", "Chat", a plugin name… */
    readonly agent: string,
    /** What, for the undo button: "set_styles", "Make the header sticky"… */
    readonly label: string,
  ) {}
}

export type AgentActivity = { ids: string[]; agent: string; label: string };
export type AgentHistoryState = { undo: string | null; redo: string | null };

export class AgentHistory extends EventEmitter<{ activity: [AgentActivity]; change: [AgentHistoryState] }> {
  private undoManager: Y.UndoManager;
  /** Label of the step being undone/redone, for the item it creates on the opposite stack. */
  private moving: unknown = null;

  constructor(private doc: Y.Doc) {
    super();
    this.undoManager = new Y.UndoManager([nodesOf(doc), framesOf(doc), pagesOf(doc), tokensOf(doc)], {
      trackedOrigins: new Set([AgentOrigin]),
      // Steps are delimited explicitly (begin/end), never by time.
      captureTimeout: 24 * 60 * 60 * 1000,
    });
    this.undoManager.on("stack-item-added", (e: { stackItem: { meta: Map<string, unknown> }; origin: unknown; type: string }) => {
      if (e.origin instanceof AgentOrigin) e.stackItem.meta.set("label", `${e.origin.agent}: ${e.origin.label}`);
      else if (e.origin === this.undoManager && this.moving) e.stackItem.meta.set("label", this.moving);
      this.emit("change", this.state);
    });
    this.undoManager.on("stack-item-popped", () => this.emit("change", this.state));
    this.undoManager.on("stack-cleared", () => this.emit("change", this.state));
    doc.on("afterTransaction", (tr: Y.Transaction) => {
      if (!(tr.origin instanceof AgentOrigin)) return;
      const ids = touchedNodes(doc, tr);
      if (ids.length) this.emit("activity", { ids, agent: tr.origin.agent, label: tr.origin.label });
    });
  }

  /** Start a new undo step for an agent action. */
  begin() {
    this.undoManager.stopCapturing();
  }

  /** Close the current step. */
  end() {
    this.undoManager.stopCapturing();
  }

  /** Run one agent action as its own undo step. */
  async step<T>(fn: () => Promise<T> | T): Promise<T> {
    this.begin();
    try {
      return await fn();
    } finally {
      this.end();
    }
  }

  get state(): AgentHistoryState {
    const label = (stack: { meta: Map<string, unknown> }[]) => {
      const item = stack[stack.length - 1];
      return item ? String(item.meta.get("label") ?? "AI change") : null;
    };
    return { undo: label(this.undoManager.undoStack), redo: label(this.undoManager.redoStack) };
  }

  undo() {
    this.move(this.undoManager.undoStack, () => this.undoManager.undo());
  }

  redo() {
    this.move(this.undoManager.redoStack, () => this.undoManager.redo());
  }

  private move(from: { meta: Map<string, unknown> }[], fn: () => void) {
    this.moving = from[from.length - 1]?.meta.get("label") ?? null;
    try {
      fn();
    } finally {
      this.moving = null;
    }
  }

  destroy() {
    this.undoManager.destroy();
  }
}

/** Element layers a transaction added or changed (deleted ones are skipped). */
export function touchedNodes(doc: Y.Doc, tr: Y.Transaction): string[] {
  const nodes: unknown = nodesOf(doc);
  const ids = new Set<string>();
  for (const [type, keys] of tr.changed) {
    if (type === nodes) {
      for (const k of keys) if (k) ids.add(k);
      continue;
    }
    let t: { parent: unknown } | null = type;
    while (t && t.parent !== nodes) t = t.parent as { parent: unknown } | null;
    if (t) ids.add(String((t as unknown as YNode).get("id")));
  }
  const map = nodesOf(doc);
  return [...ids].flatMap((id) => {
    const n = map.get(id);
    if (!n) return [];
    if (n.get("type") === "text") {
      const p = n.get("parent");
      return typeof p === "string" ? [p] : [];
    }
    return [id];
  }).filter((id, i, all) => all.indexOf(id) === i);
}
