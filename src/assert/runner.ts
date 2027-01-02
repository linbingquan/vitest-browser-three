/**
 * @internal
 * GPU test runner implementation.
 */

import { Node, StorageInstancedBufferAttribute, type StorageBufferNode } from "three/webgpu";
import type { TypedArray } from "three/webgpu";
import { Fn, If, Stack, instanceIndex, vec4 } from "three/tsl";
import { getRenderer, type BackendName, runOnAvailableBackends } from "../context.ts";
import { storageWithCount } from "../storage.ts";
import { readBufferAs, readStorage } from "../readback.ts";
import { randomCanaryValue, MAX_COLUMNS } from "./constants.ts";
import { DEFAULT_BACKENDS } from "../config.ts";
import type { AssertionKind } from "./compare.ts";
import { compareComponents, describeFailure } from "./compare.ts";
import { cpuToNode, isNode, type StorageKind } from "./convert.ts";
import { AssertionNode } from "./assertion-node.ts";
import { formatFloat } from "./format.ts";
import { captureShaderErrors } from "../shader-errors.ts";

/** Anything an assertion can compare against: a TSL node or a CPU-side constant. */
export type ExpectedValue = Node | number | number[] | TypedArray;

export interface GPUAssert {
  /** Assert `actual` strictly equals `expected` component-wise; NaN never equals anything, including itself. */
  eq: (actual: Node, expected: ExpectedValue, message?: string) => void;
  /** Assert `actual` is within `tolerance` (absolute) of `expected` component-wise: |a - e| <= tolerance. */
  closeAbs: (actual: Node, expected: ExpectedValue, tolerance?: number, message?: string) => void;
  /** Assert `actual` is within `tolerance` (relative) of `expected` component-wise: |a - e| <= tolerance * max(|a|, |e|, 1e-12). */
  closeRel: (actual: Node, expected: ExpectedValue, tolerance?: number, message?: string) => void;
  /** Assert each component of `actual` is greater than the corresponding component of `expected`. */
  greaterThan: (actual: Node, expected: ExpectedValue, message?: string) => void;
  /** Assert each component of `actual` is greater than or equal to the corresponding component of `expected`. */
  greaterThanOrEqual: (actual: Node, expected: ExpectedValue, message?: string) => void;
  /** Assert each component of `actual` is less than the corresponding component of `expected`. */
  lessThan: (actual: Node, expected: ExpectedValue, message?: string) => void;
  /** Assert each component of `actual` is less than or equal to the corresponding component of `expected`. */
  lessThanOrEqual: (actual: Node, expected: ExpectedValue, message?: string) => void;
}

export const DEFAULT_TOLERANCE = 1e-6;

export interface GPURunOptions {
  /**
   * Upper bound on assertions per gpuTest call. Buffers are sized
   * `maxAssertions * MAX_COLUMNS` rows (a 4-row stride per assertion: one row
   * per matrix column, unused rows padded). The last row is reserved for the
   * canary value, so the maximum number of actual assertions is
   * `maxAssertions - 1`. Default 64 (i.e., up to 63 assertions of any type).
   */
  maxAssertions?: number;
  /**
   * Backends to run this suite against. Defaults to the harness default,
   * or `['webgpu', 'webgl']`. Unavailable backends are soft-skipped with a
   * warning; if none are available the test fails.
   */
  backends?: readonly BackendName[];
}

interface BackendResult {
  failures: string[];
  dump: string;
  hint: string;
  kinds: StorageKind[];
}

/** Canary failure carrying the resolved storage kinds for WebGL2 recovery. */
class CanaryFailure extends Error {
  constructor(
    message: string,
    readonly kinds: StorageKind[],
  ) {
    super(message);
  }
}

/** Implementation of gpuTest for a single backend; see gpuTest for contract. */
export async function runBackend(
  name: string,
  fn: (assert: GPUAssert) => void,
  maxAssertions: number,
  backend: BackendName,
): Promise<void> {
  let result: BackendResult;
  try {
    result = await executeBackend(name, fn, maxAssertions, backend);
  } catch (error) {
    // WebGL2 transform feedback cannot register ivec4 and uvec4 storage
    // buffers in the same program. Retry with one kernel per storage kind so
    // mixed int/uint assertions still work on the WebGL2 fallback.
    if (
      backend !== "webgl" ||
      !(error instanceof CanaryFailure) ||
      !(error.kinds.includes("int") && error.kinds.includes("uint"))
    ) {
      throw error;
    }
    const results: BackendResult[] = [];
    for (const kind of (["float", "int", "uint"] as const).filter((k) => error.kinds.includes(k))) {
      results.push(await executeBackend(name, fn, maxAssertions, backend, kind));
    }
    result = {
      failures: results.flatMap((r) => r.failures),
      dump: results
        .map((r) => r.dump)
        .filter(Boolean)
        .join("\n"),
      hint: results.map((r) => r.hint).find(Boolean) ?? "",
      kinds: error.kinds,
    };
  }
  if (result.failures.length > 0) {
    throw new Error(
      `gpuTest "${name}" failed:\n${result.failures.map((f) => `  - ${f}`).join("\n")}\n\n${result.dump}${result.hint}`,
    );
  }
}

async function executeBackend(
  name: string,
  fn: (assert: GPUAssert) => void,
  maxAssertions: number,
  backend: BackendName,
  kindFilter?: StorageKind,
): Promise<BackendResult> {
  const totalRows = maxAssertions * MAX_COLUMNS;
  const canaryRow = totalRows - 1;
  const maxUsableAssertions = maxAssertions - 1;

  const actualBuffer = new StorageInstancedBufferAttribute(new Float32Array(totalRows * 4), 4);
  const expectedBuffer = new StorageInstancedBufferAttribute(new Float32Array(totalRows * 4), 4);
  // Always pass the element count explicitly: three r0.184-r0.187's WebGL2
  // fallback registers duplicate transform-feedback varyings for storage nodes
  // created without a count. r0.188 fixed that upstream, and the explicit count
  // is valid on all supported versions.
  const actualStorage = storageWithCount(actualBuffer, "vec4", totalRows);
  // Created lazily on the first float assertion: an unused storage node breaks
  // backend buffer registration on three r0.185, so an int/uint-only test must
  // not create expectedStorage for the untouched float expected buffer.
  let expectedStorage: StorageBufferNode<"vec4"> | undefined;

  // int/uint assertions need exact 32-bit integer storage; routing them
  // through Float32Array would silently collapse distinct values above 2^24.
  // Storage nodes are created lazily only when an assertion actually uses that
  // component family: unused storage nodes break buffer registration on
  // three r0.185.
  const actualIntBuffer = new StorageInstancedBufferAttribute(new Int32Array(totalRows * 4), 4);
  const expectedIntBuffer = new StorageInstancedBufferAttribute(new Int32Array(totalRows * 4), 4);
  const actualUintBuffer = new StorageInstancedBufferAttribute(new Uint32Array(totalRows * 4), 4);
  const expectedUintBuffer = new StorageInstancedBufferAttribute(new Uint32Array(totalRows * 4), 4);
  let actualIntStorage: StorageBufferNode<"ivec4"> | undefined;
  let expectedIntStorage: StorageBufferNode<"ivec4"> | undefined;
  let actualUintStorage: StorageBufferNode<"uvec4"> | undefined;
  let expectedUintStorage: StorageBufferNode<"uvec4"> | undefined;

  const renderer = await getRenderer(backend);

  // Generated once per test × backend invocation, outside the Fn() callback
  // (which may rebuild more than once) so every rebuild embeds the same
  // literal. See randomCanaryValue() for why this cannot be a shared constant.
  const canaryValue = randomCanaryValue();

  // One entry per built AssertionNode. The Fn callback may be invoked several
  // times across TSL's build stages; nodes MUST be reset at the start of each
  // invocation — rebuilding is idempotent, so the last pass's bookkeeping
  // matches what actually compiled.
  const nodes: AssertionNode[] = [];

  const makeAssertion =
    (kind: AssertionKind, tolerance: number, message?: string) =>
    (actual: Node, expected: Node) => {
      if (!isNode(actual)) {
        throw new TypeError(
          `[vitest-browser-three] gpuTest "${name}": actual value must be a TSL node, got ${actual === null ? "null" : typeof actual}.`,
        );
      }
      if (nodes.length >= maxUsableAssertions) {
        throw new Error(
          `gpuTest "${name}": exceeded maxAssertions (${maxAssertions}); raise it via options.`,
        );
      }
      const baseRow = nodes.length * MAX_COLUMNS;

      const writeColumn = (c: number, actualVec4: Node, expectedVec4: Node, kind: StorageKind) => {
        if (kindFilter !== undefined && kind !== kindFilter) return;
        If(instanceIndex.equal(baseRow + c), () => {
          if (kind === "int") {
            actualIntStorage ??= storageWithCount(actualIntBuffer, "ivec4", totalRows);
            expectedIntStorage ??= storageWithCount(expectedIntBuffer, "ivec4", totalRows);
            actualIntStorage.element(instanceIndex).assign(actualVec4);
            expectedIntStorage.element(instanceIndex).assign(expectedVec4);
          } else if (kind === "uint") {
            actualUintStorage ??= storageWithCount(actualUintBuffer, "uvec4", totalRows);
            expectedUintStorage ??= storageWithCount(expectedUintBuffer, "uvec4", totalRows);
            actualUintStorage.element(instanceIndex).assign(actualVec4);
            expectedUintStorage.element(instanceIndex).assign(expectedVec4);
          } else {
            expectedStorage ??= storageWithCount(expectedBuffer, "vec4", totalRows);
            actualStorage.element(instanceIndex).assign(actualVec4);
            expectedStorage.element(instanceIndex).assign(expectedVec4);
          }
        });
      };

      nodes.push(
        Object.assign(new AssertionNode(writeColumn, actual, expected, kind, tolerance, baseRow), {
          message,
        }),
      );
      // Stack() registers this assertion into the current Fn's statement sequence.
      // AssertionNode writes its data through setup()'s writeColumn callbacks;
      // a node that is not stacked is never compiled, so its columns would
      // silently never reach the storage buffers (all reads return 0, assertions
      // pass without firing).
      Stack(nodes[nodes.length - 1]);
    };

  const validateTolerance = (tolerance: number, method: "closeAbs" | "closeRel") => {
    if (!Number.isFinite(tolerance) || tolerance < 0) {
      throw new TypeError(
        `[vitest-browser-three] gpuTest "${name}" ${method} tolerance must be a finite non-negative number, got ${tolerance}`,
      );
    }
  };

  const assertAPI: GPUAssert = {
    eq: (a, e, msg) => makeAssertion("eq", 0, msg)(a, isNode(e) ? e : cpuToNode(e)),
    closeAbs: (a, e, tol = DEFAULT_TOLERANCE, msg) => {
      validateTolerance(tol, "closeAbs");
      makeAssertion("closeAbs", tol, msg)(a, isNode(e) ? e : cpuToNode(e));
    },
    closeRel: (a, e, tol = DEFAULT_TOLERANCE, msg) => {
      validateTolerance(tol, "closeRel");
      makeAssertion("closeRel", tol, msg)(a, isNode(e) ? e : cpuToNode(e));
    },
    greaterThan: (a, e, msg) =>
      makeAssertion("greaterThan", 0, msg)(a, isNode(e) ? e : cpuToNode(e)),
    greaterThanOrEqual: (a, e, msg) =>
      makeAssertion("greaterThanOrEqual", 0, msg)(a, isNode(e) ? e : cpuToNode(e)),
    lessThan: (a, e, msg) => makeAssertion("lessThan", 0, msg)(a, isNode(e) ? e : cpuToNode(e)),
    lessThanOrEqual: (a, e, msg) =>
      makeAssertion("lessThanOrEqual", 0, msg)(a, isNode(e) ? e : cpuToNode(e)),
  };

  const kernel = Fn(() => {
    nodes.length = 0;

    If(instanceIndex.equal(canaryRow), () => {
      actualStorage.element(instanceIndex).assign(vec4(canaryValue, 0, 0, 0));
    });

    const result = fn(assertAPI);
    // The compute kernel is compiled synchronously during Fn() setup. An async
    // callback would resolve after compilation, silently dropping every
    // assertion after its first `await` and letting failing tests pass.
    if (result !== undefined && typeof (result as Promise<void>).then === "function") {
      throw new Error(
        `gpuTest "${name}": async callback functions are not supported because the GPU kernel is built synchronously. ` +
          `Complete any async work before calling gpuTest and use only synchronous assertions inside the callback.`,
      );
    }
  })().compute(totalRows);

  const capture = captureShaderErrors(renderer);
  let actualData: Float32Array;
  try {
    await renderer.computeAsync(kernel);

    // WebGL2 storage buffers are effectively single-read: read each buffer once
    // and share the arrays between the canary check and the comparisons.
    actualData = await readStorage(renderer, actualBuffer);

    const allKinds = [...new Set(nodes.map((node) => node.resolvedStorageKind))];
    const canaryActual = actualData[canaryRow * 4];
    if (canaryActual !== canaryValue) {
      const diagnostics = await capture.finish();
      throw new CanaryFailure(
        `gpuTest "${name}": the compute kernel never ran (canary mismatch — got ${formatFloat(canaryActual)}, expected ${formatFloat(canaryValue)}). ` +
          `This usually means the shader failed to build (invalid WGSL, e.g. a NaN or otherwise malformed literal reaching generated shader source) ` +
          `and the failure was only reported asynchronously — check the browser console for the underlying GPU compile error. ` +
          `Without the canary, every assertion would have silently compared a never-written 0 against a never-written 0 and passed.` +
          (diagnostics ? `\n\nUnderlying shader diagnostics:\n${diagnostics}` : ""),
        allKinds,
      );
    }
  } finally {
    await capture.finish();
  }

  // Check BEFORE reading expectedStorage: with zero assertions it is never
  // written by the kernel, and reading an unwritten storage buffer trips
  // three r0.185's "reading 'size'" backend error.
  if (nodes.length === 0) {
    throw new Error(`gpuTest "${name}" contains no assertions.`);
  }

  // Read each buffer at most once (WebGL2 storage buffers are single-read),
  // and only read integer buffers when an assertion actually used them.
  const usedKinds = new Set(
    nodes
      .filter((node) => kindFilter === undefined || node.resolvedStorageKind === kindFilter)
      .map((node) => node.resolvedStorageKind),
  );
  // expectedBuffer is written only by float assertions; reading an untouched
  // storage buffer trips three r0.185's "reading 'size'" backend error.
  const expectedFloat = usedKinds.has("float") ? await readStorage(renderer, expectedBuffer) : null;
  const actualInt = usedKinds.has("int")
    ? await readBufferAs(renderer, actualIntBuffer, Int32Array)
    : null;
  const expectedInt = usedKinds.has("int")
    ? await readBufferAs(renderer, expectedIntBuffer, Int32Array)
    : null;
  const actualUint = usedKinds.has("uint")
    ? await readBufferAs(renderer, actualUintBuffer, Uint32Array)
    : null;
  const expectedUint = usedKinds.has("uint")
    ? await readBufferAs(renderer, expectedUintBuffer, Uint32Array)
    : null;

  const collectNode = (node: AssertionNode) => {
    const aData =
      node.resolvedStorageKind === "int"
        ? actualInt!
        : node.resolvedStorageKind === "uint"
          ? actualUint!
          : actualData;
    const eData =
      node.resolvedStorageKind === "int"
        ? expectedInt!
        : node.resolvedStorageKind === "uint"
          ? expectedUint!
          : expectedFloat!;
    const actual: number[] = [];
    const expected: number[] = [];
    for (let c = 0; c < node.resolvedColumns; c++) {
      const base = (node.baseRow + c) * 4;
      actual.push(...aData.slice(base, base + node.resolvedColumnLength));
      expected.push(...eData.slice(base, base + node.resolvedColumnLength));
    }
    return { actual, expected };
  };

  const failures: string[] = [];
  const failedIds: number[] = [];
  nodes.forEach((node, id) => {
    if (kindFilter !== undefined && node.resolvedStorageKind !== kindFilter) return;
    const { actual, expected } = collectNode(node);
    const label = node.message || `${name} #${id}`;
    const results = compareComponents(actual, expected, node.kind, node.tolerance);
    for (const d of results) {
      if (!d.ok) {
        failures.push(describeFailure(node.kind, node.tolerance, d, label));
        failedIds.push(id);
        break; // one line per failing assertion
      }
    }
  });

  if (failures.length > 0) {
    const dump = failedIds
      .map((id) => {
        const node = nodes[id];
        const { actual, expected } = collectNode(node);
        return [
          `assertion #${id}${node.message ? ` (${node.message})` : ""} [${node.resolvedType}]`,
          `  actual  : (${actual.map(formatFloat).join(", ")})`,
          `  expected: (${expected.map(formatFloat).join(", ")})`,
        ].join("\n");
      })
      .join("\n");
    const hint =
      failedIds
        .map((id) => {
          const node = nodes[id];
          const { actual, expected } = collectNode(node);
          return transposeHint(node.resolvedType, actual, expected, node.kind, node.tolerance);
        })
        .find(Boolean) ?? "";
    return {
      failures,
      dump,
      hint,
      kinds: [...usedKinds],
    };
  }
  return { failures: [], dump: "", hint: "", kinds: [...usedKinds] };
}

/**
 * When a matrix assertion fails, check whether transposing the CPU array turns
 * it into a pass. TSL's `mat4(Matrix4)` / `mat3(Matrix3)` conversion transposes
 * three.js's column-major `.elements`, while CPU array constants are consumed
 * in TSL constructor order — a very common source of confusion.
 */
function transposeHint(
  type: string | null,
  actual: number[],
  expected: number[],
  kind: AssertionKind,
  tolerance: number,
): string {
  if ((type !== "mat3" && type !== "mat4") || actual.length !== expected.length) return "";
  const n = type === "mat3" ? 3 : 4;
  const transposed = Array.from(
    { length: n * n },
    (_, row) => expected[(row % n) * n + Math.floor(row / n)],
  );
  if (!compareComponents(actual, transposed, kind, tolerance).every((r) => r.ok)) return "";
  return (
    `\nhint: TSL's ${type}(Matrix3/Matrix4) transposes three.js's .elements relative to TSL constructor order, ` +
    `while CPU array expectations use TSL constructor order. Pass the transposed elements ` +
    `(e.g. [e[0], e[${n}], ...]) or assert via a transform instead.`
  );
}

/**
 * Run TSL assertions on the GPU, batching them into one compute dispatch
 * per requested backend.
 *
 * Supports scalars, vecN, mat3 and mat4. `fn` is called synchronously during
 * graph build, must be idempotent (it may run more than once), and must not be
 * async — returning a Promise is rejected instead of silently dropping
 * assertions after `await`. Unavailable backends are soft-skipped; if none are
 * available, the test fails.
 *
 * @param name - Test name used in error messages.
 * @param fn - Callback receiving the assertion API. May be invoked multiple
 *   times; do not rely on call count or mutate external state.
 * @param options - Optional configuration. See {@link GPURunOptions}.
 * @returns Resolves after all assertions pass on every available backend;
 *   rejects on first failure.
 *
 * @example
 * ```ts
 * await gpuTest('vec4 add', ({ eq, closeAbs }) => {
 *   eq(vec4(1, 2, 3, 4).add(vec4(10, 20, 30, 40)), vec4(11, 22, 33, 44));
 *   closeAbs(vec2(1, 2).mul(3), vec2(3, 6), 1e-6);
 * });
 * ```
 */
export async function gpuTest(
  name: string,
  fn: (assert: GPUAssert) => void,
  options: GPURunOptions = {},
): Promise<void> {
  if (typeof fn !== "function") {
    throw new TypeError(
      `[vitest-browser-three] gpuTest "${name}": callback must be a function, got ${fn === null ? "null" : typeof fn}.`,
    );
  }
  const maxAssertions = options.maxAssertions ?? 64;
  if (!Number.isInteger(maxAssertions) || maxAssertions < 1) {
    throw new Error(
      `[vitest-browser-three] gpuTest "${name}": maxAssertions must be a positive integer.`,
    );
  }

  await runOnAvailableBackends(
    options.backends ?? DEFAULT_BACKENDS,
    `gpuTest "${name}"`,
    (backend) => runBackend(name, fn, maxAssertions, backend),
  );
}
