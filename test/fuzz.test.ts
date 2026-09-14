import { describe, it, expect } from "vitest";
import { cos, sin, vec2 } from "three/tsl";
import { gpuFuzzTest } from "../src/index.ts";
import { DEFAULT_BACKENDS } from "../src/config.ts";

describe("gpuFuzzTest", () => {
  it("sin over 128 instances matches CPU reference", async () => {
    await gpuFuzzTest("sin", {
      instances: 128,
      input: (i) => (i / 128) * Math.PI * 2,
      test: (x) => sin(x),
      expected: (x) => Math.sin(x),
      tolerance: 1e-3,
      backends: DEFAULT_BACKENDS,
      absolute: true, // sin(π) differs between f32 (GPU) and f64 (CPU) precision
    });
  });

  it("pythagorean identity sin^2 + cos^2 = 1 over 64 instances", async () => {
    await gpuFuzzTest("sin-cos-identity", {
      instances: 64,
      input: (i) => (i / 64) * Math.PI,
      test: (x) =>
        sin(x)
          .mul(sin(x))
          .add(cos(x).mul(cos(x))),
      expected: () => 1,
      backends: DEFAULT_BACKENDS,
      tolerance: 1e-3, // squared sin/cos approximation errors accumulate
    });
  });

  it("vec2(x, 2x).length() matches Math.hypot", async () => {
    await gpuFuzzTest("normalize-length", {
      instances: 32,
      input: (i) => 0.1 + (i / 32) * 9.9,
      test: (x) => vec2(x, x.mul(2)).length(),
      expected: (x) => Math.hypot(x, 2 * x),
      backends: DEFAULT_BACKENDS,
    });
  });

  it("rejects invalid instance counts", async () => {
    await expect(
      gpuFuzzTest("bad-count", {
        instances: 0,
        input: () => 0,
        test: (x) => x,
        expected: (x) => x,
        backends: DEFAULT_BACKENDS,
      }),
    ).rejects.toThrow(/positive integer/);
  });

  it("gpuFuzzTest expected rejects invalid component counts", async () => {
    await expect(
      gpuFuzzTest("bad-expected", {
        instances: 2,
        input: (i) => i,
        test: (x) => x,
        expected: () => [1, 2, 3, 4, 5],
        backends: DEFAULT_BACKENDS,
      }),
    ).rejects.toThrow(/components, got 5/);
  });

  it("accepts 1-component array as scalar (broadcast)", async () => {
    await gpuFuzzTest("scalar-array", {
      instances: 4,
      input: (i) => i,
      test: (x) => x,
      expected: (x) => [x], // should broadcast like a scalar
      backends: DEFAULT_BACKENDS,
    });
  });

  it("reports failing instance index and input", async () => {
    await expect(
      gpuFuzzTest("failing-fuzz", {
        instances: 8,
        input: (i) => i,
        test: (x) => x.mul(10),
        expected: (x) => (x === 5 ? 999 : x * 10), // only instance 5 is wrong
        backends: DEFAULT_BACKENDS,
      }),
    ).rejects.toThrow(/instance 5 \(input 5\.0\)/);
  });
});
