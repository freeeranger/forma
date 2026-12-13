/**
 * What a chat turn did to the design, in words ("Made Landing", "Changed CTA
 * and Headline", "Deleted 2 layers"), which layers "Show" should select, and
 * the follow-ups worth offering next. The store snapshots the layers that
 * exist when a turn starts, so new layers can be told apart from edited ones.
 */
import { attrsOf, frameOf, getNode, isFrame, layerName, nodesOf, parentOf, styleOf, textContent } from "@design/core";
import { doc } from "../../state/doc";

type Assistant = { changed?: string[]; made?: string[]; removed?: string[]; summary?: string; undone?: boolean };

/** Every layer at the start of a turn: its name and parent (for what the turn deletes). */
export type Snapshot = Map<string, { name: string; parent: string | null }>;

export function snapshot(): Snapshot {
  const out: Snapshot = new Map();
  for (const [id, n] of nodesOf(doc)) {
    if (n.get("type") === "text") continue;
    out.set(id, { name: nameOf(id) ?? "", parent: parentOf(n) });
  }
  return out;
}

const clip = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** A layer as a person names it: its name, else its text in quotes, else nothing. */
function nameOf(id: string): string | null {
  const n = getNode(doc, id);
  if (!n) return null;
  const name = attrsOf(n)?.get("data-name");
  if (name) return clip(name);
  const text = textContent(doc, id, 28);
  return text ? `“${text}”` : null;
}

/** "Landing", "Landing and Pricing", or "3 frames": names only when they're few and all known. */
function list(names: (string | null)[], what: string): string {
  if (names.length === 1 && names[0]) return names[0];
  if (names.length === 2 && names[0] && names[1]) return `${names[0]} and ${names[1]}`;
  return `${names.length} ${what}${names.length === 1 ? "" : "s"}`;
}

const alive = (id: string) => !!getNode(doc, id);

/** New layers at the top of what the turn made (not their insides). */
function madeRoots(item: Assistant): string[] {
  const made = new Set(item.made ?? []);
  return [...made].filter((id) => {
    const n = getNode(doc, id);
    if (!n) return false;
    const parent = parentOf(n);
    return !parent || !made.has(parent);
  });
}

/** Layers that existed before and were changed (not just given new children). */
function edited(item: Assistant): string[] {
  const made = new Set(item.made ?? []);
  const roots = madeRoots(item);
  const hosts = new Set(roots.map((id) => parentOf(getNode(doc, id)!)).filter(Boolean));
  return (item.changed ?? []).filter((id) => !made.has(id) && !hosts.has(id) && alive(id));
}

/**
 * When a turn ends: which of its changed layers are new, which layers it deleted (top-most, with their
 * names, since they're gone), and the sentence for the row under the reply.
 */
export function settle(item: Assistant, before: Snapshot, deletes: boolean): Pick<Assistant, "made" | "removed" | "summary"> {
  const made = (item.changed ?? []).filter((id) => !before.has(id));
  const removed: string[] = [];
  const removedParents = new Set<string>();
  // Only when the turn ran a deleting step: layers the person deletes meanwhile aren't the AI's doing.
  if (deletes) {
    for (const [id, b] of before) {
      if (alive(id)) continue;
      if (b.parent && before.has(b.parent) && !alive(b.parent)) continue; // inside something else that went
      removed.push(b.name || "");
      if (b.parent) removedParents.add(b.parent);
    }
  }
  const next = { ...item, made };
  const roots = madeRoots(next);
  const frames = roots.filter((id) => isFrame(getNode(doc, id)));
  const added = roots.filter((id) => !isFrame(getNode(doc, id)));
  const changed = edited(next).filter((id) => !removedParents.has(id));
  const phrases: string[] = [];
  if (frames.length) phrases.push(`made ${list(frames.map(nameOf), "frame")}`);
  if (added.length) phrases.push(`added ${list(added.map(nameOf), "layer")}`);
  if (changed.length) {
    const inFrames = new Set(changed.map((id) => frameOf(doc, id)));
    const [frame] = inFrames;
    const where =
      changed.length > 2 && inFrames.size === 1 && frame && !changed.includes(frame) ? ` in ${clip(layerName(doc, frame))}` : "";
    phrases.push(`changed ${list(changed.map(nameOf), "layer")}${where}`);
  }
  if (removed.length)
    phrases.push(
      `deleted ${list(
        removed.map((n) => n || null),
        "layer",
      )}`,
    );
  const sentence = phrases.join(", ");
  return { made, removed, summary: sentence ? sentence[0].toUpperCase() + sentence.slice(1) : undefined };
}

/** The row's words: the sentence saved when the turn ended, or (older transcripts) a count. */
export function describeTurn(item: Assistant): string {
  if (item.summary) return item.summary;
  const n = (item.changed ?? []).filter(alive).length;
  return `Changed ${n} layer${n === 1 ? "" : "s"}`;
}

/** What "Show" selects: the new frames and layers and the edited ones, not everything inside them. */
export function showTargets(item: Assistant): string[] {
  if (!item.made) return (item.changed ?? []).filter(alive);
  const out = [...madeRoots(item), ...edited(item)];
  return out.length ? out : (item.changed ?? []).filter(alive);
}

export type FollowUp = { label: string; prompt: string };

const widthOf = (id: string) => Number.parseFloat(String(styleOf(getNode(doc, id)!)?.get("width") ?? "")) || 0;

/** Two or three next steps after a turn that changed the design (no model call: rules on what it did). */
export function followUps(item: Assistant): FollowUp[] {
  if (item.undone || !item.changed?.length) return [];
  const variations = (name: string): FollowUp => ({
    label: "Try 3 variations",
    prompt: `Make 3 distinct variations of ${name} side by side so I can pick one`,
  });
  const frames = madeRoots(item).filter((id) => isFrame(getNode(doc, id)));
  // Options to compare (the variations tool names them "… — Option A"): push them apart, or more of them.
  if (frames.length > 1 && frames.every((id) => / — Option [A-Z]{1,2}$/.test(layerName(doc, id)))) {
    return [
      { label: "Make them more different", prompt: "Make the options more different from each other" },
      {
        label: "Try 3 more",
        prompt: `Make 3 more distinct variations of ${layerName(doc, frames[0]).replace(/ — Option [A-Z]{1,2}$/, "")} side by side so I can pick one`,
      },
    ];
  }
  if (frames.length) {
    const id = frames[0];
    const name = layerName(doc, id);
    const width = widthOf(id);
    return [
      width && width <= 600
        ? { label: "Make a desktop version", prompt: `Make a desktop version of ${name} next to it` }
        : { label: "Make a mobile version", prompt: `Make a mobile version of ${name} (390px wide) next to it` },
      variations(name),
      { label: "Make a dark version", prompt: `Make a dark version of ${name} next to it` },
    ];
  }
  const targets = showTargets(item);
  if (!targets.length) return [];
  // One layer: that one. Several: the frame they're in, if they share one.
  const frames2 = new Set(targets.map((id) => frameOf(doc, id)));
  const [frame] = frames2;
  const target = targets.length === 1 ? targets[0] : frames2.size === 1 && frame ? frame : null;
  if (!target) return [];
  const name = layerName(doc, target);
  return [
    { ...variations(name), label: "Try 3 variations of this" },
    { label: "Tighten the spacing", prompt: `Tighten the spacing in ${name}` },
  ];
}
