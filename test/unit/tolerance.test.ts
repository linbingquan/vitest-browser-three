import { describe, it, expect } from "vitest";
import { closeRelCompare, closeAbsCompare, compareComponents } from "../../src/assert/compare.ts";

describe("closeRelCompare", () => {
  it("passes when actual equals expected", () => {
    expect(closeRelCompare(1.0, 1.0, 1e-6)).toBe(true);
  });

  it("fails for small values where old floor-1 formula would pass", () => {
    // The old formula capped the allowed error at `tolerance`; here the
    // relative error is ~1e-3, so the new and old formulas disagree.
    expect(closeRelCompare(0.001001, 0.001, 1e-6)).toBe(false);
    // Stronger guard: even a tiny absolute delta must be judged by relative
    // error when the values are small.
    expect(closeRelCompare(0.000001001, 0.000001, 1e-6)).toBe(false);
  });

  it("uses 1e-12 floor to avoid division by zero and over-sensitivity", () => {
    // Both values near zero: allowed error is based on the 1e-12 floor, so
    // tiny differences between them pass.
    expect(closeRelCompare(1e-15, 1e-15, 1e-6)).toBe(true);
    expect(closeRelCompare(0, 0, 1e-6)).toBe(true);
    // But the difference must not exceed tolerance * 1e-12.
    expect(closeRelCompare(0, 1e-15, 1e-6)).toBe(false);
  });

  it("uses max(|a|, |e|) for symmetric scaling", () => {
    // When |a| is much larger than |e|, the tolerance must NOT scale from |e| alone.
    expect(closeRelCompare(100, 0.001, 1e-6)).toBe(false);
    expect(closeRelCompare(0.001, 100, 1e-6)).toBe(false);
  });

  it("handles boundary exactly at tolerance", () => {
    const tol = 1e-6;
    expect(closeRelCompare(1.0 + tol, 1.0, tol)).toBe(true);
    expect(closeRelCompare(1.0 + 2 * tol, 1.0, tol)).toBe(false);
  });

  it("tolerance = 0 behaves as exact equality", () => {
    expect(closeRelCompare(1.0, 1.0, 0)).toBe(true);
    expect(closeRelCompare(1.000001, 1.0, 0)).toBe(false);
  });

  it("treats equal non-finite values as equal (consistent with eq)", () => {
    expect(closeRelCompare(Infinity, Infinity, 1e-6)).toBe(true);
    expect(closeRelCompare(-Infinity, -Infinity, 1e-6)).toBe(true);
    expect(closeRelCompare(NaN, NaN, 1e-6)).toBe(false); // NaN never equals anything
  });

  it("never treats a non-finite value as close to a different value", () => {
    // Regression: the relative bound scales to Infinity, so without the
    // finite guard `Infinity <= Infinity` accepted any pair.
    expect(closeRelCompare(Infinity, -Infinity, 1e-6)).toBe(false);
    expect(closeRelCompare(Infinity, 5, 1e-6)).toBe(false);
    expect(closeRelCompare(5, Infinity, 1e-6)).toBe(false);
    expect(closeRelCompare(Infinity, 1e308, 1e-6)).toBe(false);
  });
});

describe("closeAbsCompare", () => {
  it("passes when |actual - expected| <= tolerance", () => {
    expect(closeAbsCompare(1.0, 1.0, 1e-6)).toBe(true);
    expect(closeAbsCompare(1.0 + 1e-7, 1.0, 1e-6)).toBe(true);
    expect(closeAbsCompare(1.0, 1.0 + 1e-6, 1e-6)).toBe(true);
  });

  it("fails when the difference exceeds tolerance", () => {
    expect(closeAbsCompare(1.0 + 2e-6, 1.0, 1e-6)).toBe(false);
    expect(closeAbsCompare(1.0, 1.0 - 2e-6, 1e-6)).toBe(false);
  });

  it("tolerance = 0 behaves as exact equality", () => {
    expect(closeAbsCompare(1.0, 1.0, 0)).toBe(true);
    expect(closeAbsCompare(1.000001, 1.0, 0)).toBe(false);
  });

  it("works with negative values", () => {
    expect(closeAbsCompare(-1.0, -1.0, 1e-6)).toBe(true);
    expect(closeAbsCompare(-1.0000001, -1.0, 1e-6)).toBe(true);
    expect(closeAbsCompare(-1.001, -1.0, 1e-6)).toBe(false);
  });

  it("handles values near zero", () => {
    expect(closeAbsCompare(0, 0, 1e-6)).toBe(true);
    expect(closeAbsCompare(1e-7, 0, 1e-6)).toBe(true);
    expect(closeAbsCompare(1e-5, 0, 1e-6)).toBe(false);
  });

  it("treats equal non-finite values as equal (consistent with eq)", () => {
    expect(closeAbsCompare(Infinity, Infinity, 1e-6)).toBe(true);
    expect(closeAbsCompare(-Infinity, -Infinity, 1e-6)).toBe(true);
    expect(closeAbsCompare(Infinity, -Infinity, 1e-6)).toBe(false);
    expect(closeAbsCompare(NaN, NaN, 1e-6)).toBe(false);
  });
});

describe("compareComponents (gpuTest path)", () => {
  // Regression: the closeAbs branch used to inline `Math.abs(a - e) <= tolerance`,
  // bypassing closeAbsCompare and misjudging Infinity vs Infinity (NaN) as failure.
  it("closeAbs routes through closeAbsCompare: equal infinities pass", () => {
    expect(compareComponents([Infinity], [Infinity], "closeAbs", 1e-6)[0].ok).toBe(true);
    expect(compareComponents([-Infinity], [-Infinity], "closeAbs", 1e-6)[0].ok).toBe(true);
  });

  it("closeAbs still rejects opposite infinities", () => {
    expect(compareComponents([Infinity], [-Infinity], "closeAbs", 1e-6)[0].ok).toBe(false);
  });

  it("closeRel routes through closeRelCompare", () => {
    expect(compareComponents([Infinity], [Infinity], "closeRel", 1e-6)[0].ok).toBe(true);
    expect(compareComponents([Infinity], [5], "closeRel", 1e-6)[0].ok).toBe(false);
  });
});
