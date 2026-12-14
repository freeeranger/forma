/** The parts of Skia's PathKit (pathkit-wasm) the geometry engine uses. */
export interface SkPath {
  op(other: SkPath, op: number): SkPath | null;
  stroke(opts: { width: number; join?: number; cap?: number; miter_limit?: number }): SkPath | null;
  dash(on: number, off: number, phase: number): SkPath | null;
  simplify(): SkPath | null;
  setFillType(t: number): void;
  getFillTypeString(): string;
  copy(): SkPath;
  toSVGString(): string;
  getBounds(): { fLeft: number; fTop: number; fRight: number; fBottom: number };
  delete(): void;
}
export interface PathKitModule {
  FromSVGString(d: string): SkPath;
  NewPath(): SkPath;
  PathOp: { UNION: number; DIFFERENCE: number; INTERSECT: number; XOR: number; REVERSE_DIFFERENCE: number };
  FillType: { WINDING: number; EVENODD: number };
  StrokeJoin: { MITER: number; ROUND: number; BEVEL: number };
  StrokeCap: { BUTT: number; ROUND: number; SQUARE: number };
}
