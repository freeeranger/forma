/**
 * Drags in progress, marked on <body> (follow.ts waits for them to end). The gesture's cursor shows
 * on a shield over the window (index.css) instead of on every element: restyling a big design's
 * thousands of layers at the start and end of each drag takes a noticeable moment.
 */
export type Gesture = "is-panning" | "is-dragging" | "is-scrubbing";
/** Start or end a drag. Start it once the pointer moves: a plain click (or double-click) must still reach what's under it. */
export function setGesture(gesture: Gesture, on: boolean) {
  if (on && !document.querySelector(".gesture-shield")) {
    const shield = document.createElement("div");
    shield.className = "gesture-shield";
    shield.setAttribute("aria-hidden", "true");
    document.body.append(shield);
  }
  document.body.classList.toggle(gesture, on);
}
