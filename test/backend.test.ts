import { describe, it, expect } from "vitest";
import { float, sin, vec3 } from "three/tsl";
import { gpuTest, gpuFuzzTest, isBackendAvailable, DEFAULT_BACKENDS } from "../src/index.ts";

describe("multi-backend support", () => {
  it("provides every backend required by REQUIRE_BACKENDS", async () => {
    for (const backend of __REQUIRE_BACKENDS__) {
      const available = await isBackendAvailable(backend as "webgpu" | "webgl");
      if (!available) {
        throw new Error(
          `Required GPU backend "${backend}" is unavailable (REQUIRE_BACKENDS=${__REQUIRE_BACKENDS__.join(",")}).`,
        );
      }
    }
  });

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

  it("tags per-backend failures and preserves the original error as cause", async () => {
    let caught: unknown;
    try {
      await gpuTest(
        "backend-tag",
        ({ eq }) => {
          eq(float(1), vec3(1, 2, 3)); // type mismatch -> throws while building the kernel
        },
        { backends: DEFAULT_BACKENDS },
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const error = caught as Error;
    expect(error.message).toMatch(/\[backend: (webgpu|webgl)\]/);
    expect(error.message).toMatch(/type mismatch/);
    expect(error.cause).toBeInstanceOf(Error);
  });
});
