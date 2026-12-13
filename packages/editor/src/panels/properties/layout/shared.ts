/** Helpers the layout sections share. */
import { elementFor } from "../../../canvas/renderer";
import { MIXED } from "../model";

export const same = <T>(vals: T[]): T | typeof MIXED => (vals.every((v) => v === vals[0]) ? vals[0] : MIXED);
export const str = (v: number | undefined | typeof MIXED) =>
  v === MIXED ? MIXED : v === undefined || Number.isNaN(v) ? undefined : String(v);
export const cs = (id: string) => {
  const el = elementFor(id);
  return el ? getComputedStyle(el) : null;
};
