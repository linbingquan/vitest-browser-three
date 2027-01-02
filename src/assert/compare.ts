/**
 * @internal
 * Comparison logic for assertion results.
 */

import { ZERO_FLOOR } from "./constants.ts";
import { formatFloat } from "./format.ts";

export type AssertionKind =
  | "eq"
  | "closeAbs"
  | "closeRel"
  | "greaterThan"
  | "greaterThanOrEqual"
  | "lessThan"
  | "lessThanOrEqual";

export const RELATIONAL_OPS: Partial<Record<AssertionKind, string>> = {
  greaterThan: ">",
  greaterThanOrEqual: ">=",
  lessThan: "<",
  lessThanOrEqual: "<=",
};

/**
 * Standard relative tolerance comparison.
 * Returns true iff `actual === expected` (including same-sign `±Infinity`) or,
 * for finite values, `|actual - expected| <= tolerance * max(|actual|, |expected|, ZERO_FLOOR)`.
 * Non-finite values are close only when exactly equal.
 *
 * Using `max(|a|, |e|)` (rather than `|e|` alone) keeps the tolerance
 * symmetric so that a tiny `expected` does not make the test trivially easy
 * to satisfy; `ZERO_FLOOR` covers the case where both values are near zero.
 *
 * Shared by `compareComponents` (gpuTest path) and `runFuzzBackend`
 * (gpuFuzzTest path) so both APIs use identical semantics.
 */
export function closeRelCompare(actual: number, expected: number, tolerance: number): boolean {
  // Exact equality, including same-sign infinities (Inf - Inf would be NaN).
  if (actual === expected) return true;
  // Relative tolerance is ill-defined against a non-finite value: the scaled
  // bound would itself be Infinity, so `Infinity <= Infinity` would accept any
  // pair (e.g. Inf vs finite, or +Inf vs -Inf). Reject non-finite mismatches.
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  return (
    Math.abs(actual - expected) <=
    tolerance * Math.max(Math.abs(actual), Math.abs(expected), ZERO_FLOOR)
  );
}

/**
 * Absolute tolerance comparison.
 * Returns true iff `actual === expected` or `|actual - expected| <= tolerance`.
 */
export function closeAbsCompare(actual: number, expected: number, tolerance: number): boolean {
  // See closeRelCompare: keep non-finite equality consistent with eq().
  if (actual === expected) return true;
  return Math.abs(actual - expected) <= tolerance;
}

export interface ComparisonResult {
  index: number;
  actual: number;
  expected: number;
  ok: boolean;
}

export function compareComponents(
  actual: number[],
  expected: number[],
  kind: AssertionKind,
  tolerance: number,
): ComparisonResult[] {
  if (actual.length !== expected.length) {
    throw new Error(
      `[vitest-browser-three] compareComponents: actual length ${actual.length} != expected length ${expected.length}`,
    );
  }
  return actual.map((a, i) => {
    const e = expected[i];
    let ok: boolean;
    switch (kind) {
      case "eq":
        ok = a === e;
        break;
      case "closeAbs":
        ok = closeAbsCompare(a, e, tolerance);
        break;
      case "closeRel":
        ok = closeRelCompare(a, e, tolerance);
        break;
      case "greaterThan":
        ok = a > e;
        break;
      case "greaterThanOrEqual":
        ok = a >= e;
        break;
      case "lessThan":
        ok = a < e;
        break;
      case "lessThanOrEqual":
        ok = a <= e;
        break;
      default: {
        // Exhaustiveness check: if a new AssertionKind is added without a
        // matching case above, `kind` will not be narrowed to `never` here
        // and TypeScript will error on the assignment below.
        const _exhaustive: never = kind;
        throw new Error(
          `[vitest-browser-three] compareComponents: unhandled assertion kind "${String(_exhaustive)}".`,
        );
      }
    }
    return { index: i, actual: a, expected: e, ok };
  });
}

export function describeFailure(
  kind: AssertionKind,
  tolerance: number,
  d: ComparisonResult,
  label: string,
): string {
  const op = RELATIONAL_OPS[kind];
  const expected = formatFloat(d.expected);
  const actual = formatFloat(d.actual);
  const values = `expected ${expected}, got ${actual}`;
  // `eq` is exact equality (no tolerance); only closeAbs/closeRel report one.
  // For closeRel, report the actual allowed error too: near zero the
  // ZERO_FLOOR-scaled bound can be orders of magnitude smaller than
  // `tolerance`, which otherwise makes failures look inexplicable.
  const core = op
    ? `expected ${op} ${expected}, got ${actual}`
    : kind === "eq"
      ? values
      : kind === "closeRel"
        ? `${values} (tolerance ${tolerance}, effective bound ${formatFloat(tolerance * Math.max(Math.abs(d.actual), Math.abs(d.expected), ZERO_FLOOR))})`
        : `${values} (tolerance ${tolerance})`;
  return `${label}, component ${d.index}: ${core}`;
}
