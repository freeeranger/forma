declare module "fontkit" {
  /** Open a font file (TTF, OTF, WOFF, WOFF2, or a collection). */
  export function create(data: Uint8Array): unknown;
}
