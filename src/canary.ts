/**
 * @internal
 * Shared canary failure formatting for gpuTest and gpuFuzzTest.
 */
import { formatFloat } from "./assert/format.ts";

/**
 * Build the error message used when the canary row was not written by the
 * compute kernel. Both gpuTest and gpuFuzzTest reserve one row for a random
 * canary so a shader that fails to build cannot silently compare zeroed
 * buffers; this keeps the explanation and diagnostics formatting in one place.
 */
export function formatCanaryMismatch(
  label: string,
  actual: number,
  expected: number,
  diagnostics: string,
): string {
  return (
    `${label}: the compute kernel never ran (canary mismatch — got ${formatFloat(actual)}, expected ${formatFloat(expected)}). ` +
    `This usually means the shader failed to build (invalid WGSL, e.g. a NaN or otherwise malformed literal reaching generated shader source) ` +
    `and the failure was only reported asynchronously — check the browser console for the underlying GPU compile error. ` +
    `Without the canary, assertions would have silently compared a never-written 0 against a never-written 0 and passed.` +
    (diagnostics ? `\n\nUnderlying shader diagnostics:\n${diagnostics}` : "")
  );
}
