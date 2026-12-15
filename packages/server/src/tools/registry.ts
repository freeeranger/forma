/**
 * The tools agents use to read and edit a design. One registry serves the
 * MCP server (Claude Code, Claude Desktop, Codex, Cursor, claude.ai…), the
 * built-in chat and imports, so they all behave the same.
 *
 * Shaped for fast, good iteration: a few big verbs (draw HTML, edit many
 * layers at once) that answer with a picture and the problems a reviewer
 * would catch, so an agent sees what it did without extra calls. Every call
 * can carry `context` (what the person asked for): it labels the agent's
 * task in the editor and makes the task one "Undo AI" step; `done` ends it.
 */
import { z } from "zod";
import { AgentOrigin } from "../agent";
import type { User } from "../sync";
import type { Workspace } from "../workspace";
import { watchScope } from "../chat/scope";
import { taskReview } from "./shared";

export type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type ToolOutput = { content: ToolContent[]; isError?: boolean };

export type ToolContext = {
  ws: Workspace;
  /** Shown to people: "Claude Code", "Chat", … */
  agent: string;
  /** The person the agent acts for, when known (hosted mode). */
  user?: User;
  /** A chat turn passes one origin so the whole turn is one undo step. */
  origin?: AgentOrigin;
  /**
   * A chat turn sent with layers selected: the layers it's about (chat/scope.ts). Reviews stick to
   * them, and changes outside them come back flagged. Updated when a selected layer is replaced.
   */
  scope?: string[];
  /** Layers the scoped chat turn made so far: its own, never "outside the selection". */
  made?: Set<string>;
  /** Local mode may fetch from localhost and private networks; hosted mode may not. */
  allowPrivateUrls: boolean;
  /** The Figma personal access token for import_figma, if the person saved one. */
  figmaToken?: () => string | undefined;
  /** View-only access: only read-only tools are offered. */
  readOnly?: boolean;
  /** Hosted mode's account-level MCP endpoint: the person's files, to pick which one to work on. */
  files?: FileAccess;
  /** Where agents report capabilities they missed (report_gap). */
  reportGap?: (text: string) => void;
  /**
   * A chat turn with full access that asks first: Claude Code asks the person, in the chat, before it
   * uses one of its own tools (the MCP `permission` tool, mcp.ts).
   */
  askPermission?: (tool: string, input: unknown) => Promise<{ allow: boolean; message?: string }>;
};

export type FileAccess = {
  list: () => { id: string; name: string; role: "edit" | "view"; active: boolean; url: string }[];
  open: (id: string) => Promise<void>;
  create: (name: string) => Promise<string>;
};

type Shape = z.ZodRawShape;
export type ToolDef<S extends Shape = Shape> = {
  name: string;
  title: string;
  description: string;
  input: S;
  readOnly?: boolean;
  destructive?: boolean;
  /** Only on hosted mode's account-level endpoint (needs ctx.files). */
  hostedOnly?: boolean;
  run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext, origin: AgentOrigin) => Promise<ToolOutput> | ToolOutput;
};

/** Accepted by every tool: what the person asked for. Writes also take done. */
export const COMMON = {
  context: z
    .string()
    .max(300)
    .optional()
    .describe("One sentence: what the person asked for (the same for every call of this task). Shown to them; labels the undo step."),
};
export const WRITE = {
  ...COMMON,
  done: z.boolean().optional().describe("true on your last change of the task."),
};

const tools: ToolDef[] = [];
export function tool<S extends Shape>(def: ToolDef<S>) {
  const input = { ...def.input, ...(def.readOnly ? COMMON : WRITE) };
  tools.push({ ...def, input } as unknown as ToolDef);
}
export const allTools = (): readonly ToolDef[] => tools;
export const findTool = (name: string) => tools.find((t) => t.name === name);

export const text = (t: string): ToolOutput => ({ content: [{ type: "text", text: t }] });
export const lines = (...ls: (string | number | false | null | undefined)[]) =>
  text(ls.filter((l): l is string => typeof l === "string" && !!l).join("\n"));

/** Run a tool: validate input, attribute edits to the agent's task, turn errors into readable tool errors. */
export async function callTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutput> {
  const def = findTool(name);
  if (!def) return { isError: true, content: [{ type: "text", text: `Unknown tool "${name}". Call guide for how to work here.` }] };
  try {
    if (ctx.readOnly && !def.readOnly && !def.hostedOnly) throw new Error("You have view-only access to this file.");
    const args = z.object(def.input).parse(rawArgs ?? {}) as Record<string, unknown>;
    const context = typeof args.context === "string" ? args.context : undefined;
    if (ctx.origin) {
      // A chat turn: it groups its own edits, and keeps to the selection it was sent with.
      if (def.readOnly || !ctx.scope?.length) return await def.run(args as never, ctx, ctx.origin);
      ctx.made ??= new Set();
      const watch = watchScope(ctx.ws.doc, ctx.scope, ctx.made);
      let note = "";
      let out: ToolOutput;
      try {
        out = await def.run(args as never, ctx, ctx.origin);
      } finally {
        note = watch.stop();
      }
      if (note) out.content.splice(1, 0, { type: "text", text: note });
      return out;
    }
    const label = ctx.ws.tasks.touch(ctx.agent, context, !def.readOnly);
    if (def.readOnly && def.name !== "finish") return await def.run(args as never, ctx, new AgentOrigin(ctx.agent, label || def.title));
    const out = await def.run(args as never, ctx, new AgentOrigin(ctx.agent, label || def.title));
    if (args.done === true || def.name === "finish") {
      // A last look before the task closes: what's still wrong anywhere it changed.
      const review = await taskReview(ctx);
      ctx.ws.tasks.end(ctx.agent);
      if (review) out.content.splice(1, 0, { type: "text", text: review });
    }
    return out;
  } catch (e) {
    const message =
      e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") : (e as Error).message;
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}
