// Public entry point. Mirrors the official vitest-browser-* community plugins:
// `vitest-browser-three` re-exports the pure API and registers automatic GPU
// resource cleanup, while `vitest-browser-three/pure` stays side-effect free.
//
// The public API is defined in src/pure.ts. `export *` (rather than an
// explicit list) guarantees the two entries never drift: any new API added
// to src/pure.ts is automatically exposed through this entry too.
import { afterAll } from "vitest";
import { disposeRenderer } from "./pure.ts";

export * from "./pure.ts";

afterAll(async () => {
  await disposeRenderer();
});
