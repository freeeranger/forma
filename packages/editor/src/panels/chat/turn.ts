/**
 * What a chat turn did to the design, in words, which layers "Show" should select, and
 * the follow-ups worth offering next. What it made, changed and deleted comes from the
 * server when the turn ends (core/chat.ts).
 */
import { editedLayers, frameOf, getNode, isFrame, layerName, madeRoots, styleOf } from "@forma/core";
import { doc } from "../../state/doc";

type Assistant = { changed?: string[]; made?: string[]; removed?: string[]; summary?: string; undone?: boolean };

const alive = (id: string) => !!getNode(doc, id);

/** The row's words: the sentence saved when the turn ended, or (older transcripts) a count. */
export function describeTurn(item: Assistant): string {
  if (item.summary) return item.summary;
  const n = (item.changed ?? []).filter(alive).length;
  return `Changed ${n} layer${n === 1 ? "" : "s"}`;
}

/** What "Show" selects: the new frames and layers and the edited ones, not everything inside them. */
export function showTargets(item: Assistant): string[] {
  if (!item.made) return (item.changed ?? []).filter(alive);
  const out = [...madeRoots(doc, item), ...editedLayers(doc, item)];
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
  const frames = madeRoots(doc, item).filter((id) => isFrame(getNode(doc, id)));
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
