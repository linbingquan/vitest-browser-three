import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/pure.ts"],
  dts: {
    generator: "tsgo",
  },
  // Keep hand-maintained "exports" in package.json: tsdown's auto
  // generation (experimental) rewrites the map without the "types"
  // conditions, breaking TypeScript consumers on node16/bundler resolution.
  deps: {
    resolveDepSubpath: true,
    neverBundle: ["three", "three/tsl", "three/webgpu", /^vitest($|\/)/, /^@vitest\//],
  },
});
