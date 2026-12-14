/**
 * The regions overlapping shapes cut each other into (faces), for divide and the shape builder.
 * Skia has no notion of faces; path-bool builds the planar arrangement and gives each region,
 * and merges any set of them back into one outline.
 */
import { FillRule as PBFill, PathBoolean, pathFromPathData, pathToPathData } from "path-bool";
import { parsePath, pathBounds, serializePath, type Bounds, type Pt, type VPath } from "../vector";
import { interiorPoint, pointInShape } from "./curves";
import type { FillRule } from "./engine";

export type FaceInput = { path: VPath; rule: FillRule };

export type Face = {
  /** The region's outline (holes included), in the inputs' coordinates. */
  d: string;
  path: VPath;
  bounds: Bounds;
  /** Indexes of the inputs that cover it, bottom to top. */
  covers: number[];
  /** A point inside it (for labels and hit tests). */
  inside: Pt;
};

export type Arrangement = {
  faces: Face[];
  /** The outline of these faces merged into one. */
  merge: (indices: number[]) => string;
  /** The face under a point, or -1. */
  faceAt: (p: Pt) => number;
};

/** Split shapes into the regions they make where they overlap. */
export function arrange(inputs: FaceInput[]): Arrangement {
  const live = inputs.map((s, i) => ({ s, i, d: serializePath(s.path) })).filter((x) => x.d.trim());
  if (!live.length) return { faces: [], merge: () => "", faceAt: () => -1 };
  const pb = new PathBoolean(
    live.map((x) => ({ path: pathFromPathData(x.d), fillRule: x.s.rule === "evenodd" ? PBFill.EvenOdd : PBFill.NonZero })),
  );
  const raw = pb.getFaces();
  const faces: Face[] = [];
  const index: number[] = [];
  raw.forEach((fp, k) => {
    const d = pathToPathData(fp, 1e-4);
    const path = parsePath(d);
    const bounds = pathBounds(path);
    const inside = interiorPoint(path, "nonzero");
    if (!bounds || !inside || bounds.maxX - bounds.minX < 0.01 || bounds.maxY - bounds.minY < 0.01) return;
    const covers = live.filter((x) => pointInShape(x.s.path, inside, x.s.rule)).map((x) => x.i);
    if (!covers.length) return;
    faces.push({ d, path, bounds, covers, inside });
    index.push(k);
  });
  return {
    faces,
    merge: (ids) => pathToPathData(pb.buildShape(ids.map((i) => index[i]).filter((k) => k !== undefined)), 1e-4),
    faceAt: (p) => {
      // Smallest face containing the point (faces don't overlap; this guards against slivers).
      let best = -1,
        area = Infinity;
      faces.forEach((f, i) => {
        if (p.x < f.bounds.minX || p.x > f.bounds.maxX || p.y < f.bounds.minY || p.y > f.bounds.maxY) return;
        if (!pointInShape(f.path, p, "nonzero")) return;
        const a = (f.bounds.maxX - f.bounds.minX) * (f.bounds.maxY - f.bounds.minY);
        if (a < area) {
          area = a;
          best = i;
        }
      });
      return best;
    },
  };
}
