/**
 * Rapier ships its wasm glue as an untyped ESM file. The app itself imports
 * the typed `rapier.js` entry; only physics tests need the glue directly.
 */
declare module "@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js" {
  export function __wbg_set_wasm(wasm: WebAssembly.Exports): void;
}
