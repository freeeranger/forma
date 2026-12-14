declare module "fontkit" {
  /** Open a font file (TTF, OTF, WOFF, WOFF2, or a collection). */
  export function create(data: Uint8Array): unknown;
}

declare module "pathkit-wasm/bin/pathkit.js" {
  /** Emscripten's loader: resolves (as a thenable) to the PathKit module. */
  const init: (opts: { locateFile?: (file: string) => string }) => unknown;
  export default init;
}
