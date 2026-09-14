import { describe, it, expect } from "vitest";
import { float, sin } from "three/tsl";
import { gpuTest, gpuFuzzTest, isBackendAvailable, DEFAULT_BACKENDS } from "../src/index.ts";

describe("multi-backend support", () => {
  it("probes at least one usable backend in this environment", async () => {
    const webgpu = await isBackendAvailable("webgpu");
    const webgl = await isBackendAvailable("webgl");
    expect([webgpu, webgl]).toContain(true);
  });

  it("runs on available requested backends", async () => {
    await gpuTest(
      "dual-backend",
      ({ eq, closeAbs }) => {
        eq(float(2).add(3), float(5));
        closeAbs(sin(float(Math.PI / 2)), float(1), 1e-3);
      },
      { backends: DEFAULT_BACKENDS, maxAssertions: 8 },
    );
  });

  it("gpuFuzzTest runs on available requested backends", async () => {
    await gpuFuzzTest("dual-backend-fuzz", {
      instances: 32,
      input: (i) => (i / 32) * Math.PI,
      test: (x) => sin(x),
      expected: (x) => Math.sin(x),
      tolerance: 1e-3,
      backends: DEFAULT_BACKENDS,
    });
  });

  it("throws when no requested backend is available", async () => {
    // Empty backends array is the only guaranteed-unavailable configuration
    // (no valid backend name can make it past validation).
    await expect(
      gpuTest("unavailable-backend", ({ eq }) => eq(float(1), float(1)), { backends: [] }),
    ).rejects.toThrow(/no requested GPU backends/);
  });
});
