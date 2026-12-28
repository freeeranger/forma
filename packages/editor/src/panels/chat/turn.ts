/**
 * What a chat turn did to the design, in words, which layers "Show" should select, and
 * the follow-ups worth offering next. What it made, changed and deleted comes from the
 * server when the turn ends (core/chat.ts).
 */
import { editedLayers, frameOf, getNode, isFrame, layerName, madeRoots, styleOf } from "@forma/core";
import { elementFor } from "../../canvas/renderer";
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

const variations = (name: string, label = "Try 3 variations"): FollowUp => ({
  label,
  prompt: `Make 3 distinct variations of ${name} side by side so I can pick one`,
});

/** Is a frame dark, going by its own background? */
function isDark(id: string) {
  const el = elementFor(id);
  const [r, g, b, a = 1] = (el &&
    getComputedStyle(el)
      .backgroundColor.match(/[\d.]+/g)
      ?.map(Number)) || [255, 255, 255];
  return a > 0.5 && 0.299 * r + 0.587 * g + 0.114 * b < 90;
}

/** What to do with a whole frame: for the other kind of screen, other takes, the other theme. */
function frameIdeas(id: string): FollowUp[] {
  const name = layerName(doc, id);
  const width = widthOf(id);
  const theme = isDark(id) ? "light" : "dark";
  return [
    width && width <= 600
      ? { label: "Make a desktop version", prompt: `Make a desktop version of ${name} next to it` }
      : { label: "Make a mobile version", prompt: `Make a mobile version of ${name} (390px wide) next to it` },
    variations(name),
    { label: `Make a ${theme} version`, prompt: `Make a ${theme} version of ${name} next to it` },
  ];
}

/** Something to ask for before anything was: of what's selected, of the frame in view, or for an empty page. */
export function starters(selection: string[], frame: string | undefined): FollowUp[] {
  const [id, ...more] = selection.filter(alive);
  if (id && !more.length && !isFrame(getNode(doc, id)))
    return [
      variations(layerName(doc, id), "Try 3 variations"),
      { label: "Make it stand out", prompt: `Make ${layerName(doc, id)} stand out more` },
      { label: "Tighten the spacing", prompt: `Tighten the spacing in ${layerName(doc, id)}` },
    ];
  if (more.length) return [{ label: "Make them match", prompt: "Make the selected layers match each other in size, spacing and style" }];
  const whole = id ?? frame;
  if (whole) return frameIdeas(whole);
  return [
    { label: "Login screen", prompt: "Design a login screen for a phone app" },
    { label: "Landing page", prompt: "Design a landing page for a new product" },
    { label: "Pricing page", prompt: "Design a pricing page with three plans" },
  ];
}

/** Two or three next steps after a turn that changed the design (no model call: rules on what it did). */
export function followUps(item: Assistant): FollowUp[] {
  if (item.undone || !item.changed?.length) return [];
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
  if (frames.length) return frameIdeas(frames[0]);
  const targets = showTargets(item);
  if (!targets.length) return [];
  // One layer: that one. Several: the frame they're in, if they share one.
  const frames2 = new Set(targets.map((id) => frameOf(doc, id)));
  const [frame] = frames2;
  const target = targets.length === 1 ? targets[0] : frames2.size === 1 && frame ? frame : null;
  if (!target) return [];
  const name = layerName(doc, target);
  return [variations(name, "Try 3 variations of this"), { label: "Tighten the spacing", prompt: `Tighten the spacing in ${name}` }];
}
