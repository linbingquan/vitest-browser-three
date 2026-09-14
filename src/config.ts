import type { BackendName } from "./context.ts";

/**
 * Default backend configuration.
 *
 * The default backend list used when no harness-level or per-call
 * `backends` option is provided. Frozen — the array itself is readonly,
 * and its contents are not mutated by any library code.
 */
export const DEFAULT_BACKENDS: readonly BackendName[] = Object.freeze(["webgpu", "webgl"]);
