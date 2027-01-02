import { Node, StorageInstancedBufferAttribute, type StorageBufferNode } from "three/webgpu";
import { Fn, If, Stack, instanceIndex, float, vec4 } from "three/tsl";
import { randomCanaryValue } from "./assert/constants.ts";
import { getRenderer, runOnAvailableBackends, type BackendName } from "./context.ts";
import { storageWithCount } from "./storage.ts";
import { DEFAULT_BACKENDS } from "./config.ts";
import { readBufferAs, readStorage } from "./readback.ts";
import { DEFAULT_TOLERANCE } from "./assert/runner.ts";
import { padToVec4, storageKindOf, toVec4, type StorageKind } from "./assert/convert.ts";
import type { NodeBuilderLike } from "./three-internals.ts";
import { formatFloat } from "./assert/format.ts";
import { closeRelCompare, closeAbsCompare } from "./assert/compare.ts";
import { captureShaderErrors } from "./shader-errors.ts";

/**
 * How to interpret a tolerance value for fuzz comparison.
 *
 * A bare `number` is shorthand for `{ kind: "relative", value: n }` — the
 * default relative comparison. An object makes the mode explicit and leaves
 * room for further kinds (e.g. `ulps`) without breaking existing call sites.
 */
export type Tolerance = number | { kind: "relative" | "absolute"; value: number };

/** A tolerance spec resolved to an explicit kind + value. */
type ResolvedTolerance = { kind: "relative" | "absolute"; tolerance: number };

/** Resolve a public tolerance spec to an explicit kind + value. */
function resolveTolerance(t: Tolerance | undefined): ResolvedTolerance {
  const v = t === undefined ? DEFAULT_TOLERANCE : t;
  if (v === null || (typeof v !== "number" && typeof v !== "object")) {
    throw new TypeError(
      `[vitest-browser-three] gpuFuzzTest tolerance must be a finite non-negative number or { kind, value } object, got ${String(v)}`,
    );
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 0) {
      throw new TypeError(
        `[vitest-browser-three] gpuFuzzTest tolerance must be a finite non-negative number, got ${v}`,
      );
    }
    return { kind: "relative", tolerance: v };
  }
  if (typeof v.value !== "number") {
    throw new TypeError(
      `[vitest-browser-three] gpuFuzzTest tolerance object must have a numeric 'value', got ${typeof v.value}`,
    );
  }
  if (!Number.isFinite(v.value) || v.value < 0) {
    throw new TypeError(
      `[vitest-browser-three] gpuFuzzTest tolerance object must have a finite non-negative numeric 'value', got ${v.value}`,
    );
  }
  if (v.kind !== "relative" && v.kind !== "absolute") {
    throw new TypeError(
      `[vitest-browser-three] gpuFuzzTest tolerance object 'kind' must be "relative" or "absolute", got ${String(v.kind)}`,
    );
  }
  return { kind: v.kind, tolerance: v.value };
}

/** Render a tolerance for error messages, including its kind so relative vs
 * absolute is unambiguous when debugging a failure. */
function describeTolerance({ kind, tolerance }: ResolvedTolerance): string {
  return `${kind} ${String(tolerance)}`;
}

/**
 * Deterministic fuzz-test spec: every instance gets one scalar input derived
 * from its index, one GPU expression evaluated on that input, and one CPU-side
 * reference value. All instances run in a single compute pass.
 */
export interface FuzzSpec {
  /** Number of instances to test. */
  instances: number;
  /** Deterministic input generator (pure function of the instance index). */
  input: (instance: number) => number;
  /** Build the actual GPU expression from the input node. */
  test: (x: Node<"float">) => Node;
  /** CPU-side reference value(s) for each instance. */
  expected: (x: number, instance: number) => number | number[];
  /**
   * Tolerance for comparisons. A bare number means relative tolerance
   * (`|a - e| <= tolerance * max(|a|, |e|, 1e-12)`); this is the default and
   * covers the overwhelming majority of cases.
   *
   * Pass `{ kind: "absolute", value }` for absolute tolerance
   * (`|a - e| <= value`) for periodic functions like sin/cos, where f32 and
   * f64 precision differences cause relative tolerance to fail near zero
   * crossings (e.g. sin(π) differs between f32 and f64).
   */
  tolerance?: Tolerance;
  /**
   * Backends to run this suite against. Defaults to the harness default,
   * or `['webgpu', 'webgl']`. Unavailable backends are soft-skipped.
   */
  backends?: readonly BackendName[];
}

/**
 * Pad a CPU-side reference value exactly like TSL's node.toVec4() would for
 * `outputCount` meaningful components. A scalar or 1-element array is only
 * valid for scalar GPU output; otherwise its padded components would compare
 * against unrelated padding/w slots of the GPU vector.
 */
function padExpected(
  value: number | number[],
  outputCount: number,
): [number, number, number, number] {
  let components: number[];
  if (typeof value === "number") {
    components = [value];
  } else if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    // Densify so sparse arrays fail the numeric check below instead of
    // silently comparing against undefined/NaN.
    components = Array.from(value as ArrayLike<number>);
  } else {
    throw new Error(
      `[vitest-browser-three] gpuFuzzTest expected must return a number or array of numbers, got ${value === null ? "null" : typeof value}`,
    );
  }
  if (components.length === 0 || components.length > 4) {
    throw new Error(
      `[vitest-browser-three] gpuFuzzTest expected must return 1-4 components, got ${components.length}`,
    );
  }
  for (let i = 0; i < components.length; i++) {
    if (typeof components[i] !== "number") {
      throw new Error(
        `[vitest-browser-three] gpuFuzzTest expected must return only numbers (component ${i} is ${String(components[i])}).`,
      );
    }
  }
  if (components.length !== outputCount) {
    throw new Error(
      `[vitest-browser-three] gpuFuzzTest expected must return ${outputCount} components to match the GPU output, got ${components.length}`,
    );
  }
  switch (outputCount) {
    case 1:
      return [components[0], components[0], components[0], components[0]];
    case 2:
      return [components[0], components[1], 0, 1];
    case 3:
      return [components[0], components[1], components[2], 1];
    default:
      return [components[0], components[1], components[2], components[3]];
  }
}

type SetupBuilder = NodeBuilderLike & Parameters<Node["getNodeType"]>[0];

/**
 * Statement node that resolves the output type at shader-build time (the only
 * place a real NodeBuilder exists) and forwards the resolved storage family and
 * component count to the harness. Mirrors AssertionNode so computed nodes
 * (OperatorNode etc., whose `.nodeType` is null until built) are classified
 * correctly instead of guessing from a detached probe node.
 */
class FuzzResultNode extends Node {
  value: Node;
  write: (kind: StorageKind, count: number, value: Node) => void;

  constructor(value: Node, write: (kind: StorageKind, count: number, value: Node) => void) {
    super("void");
    this.value = value;
    this.write = write;
  }

  setup(builder: SetupBuilder): undefined {
    const rawType = this.value.getNodeType(builder);
    const type = rawType === "color" ? "vec3" : rawType;
    const count = builder.getTypeLength(type);
    if (!(count >= 1 && count <= 4)) {
      throw new Error(
        `[vitest-browser-three] Unsupported node for GPU assertion: only scalar/vector nodes are supported (got ${type}, ${count} components).`,
      );
    }
    this.write(storageKindOf(type), count, this.value);
    return undefined;
  }
}

/** Implementation of gpuFuzzTest for a single backend; see gpuFuzzTest for contract. */
async function runFuzzBackend(
  name: string,
  spec: FuzzSpec,
  backend: BackendName,
  toleranceSpec: ResolvedTolerance,
): Promise<void> {
  const { instances, input, test, expected } = spec;
  const { kind, tolerance } = toleranceSpec;
  const compare = kind === "absolute" ? closeAbsCompare : closeRelCompare;

  const inputValues = new Float32Array(instances);
  for (let i = 0; i < instances; i++) {
    // Round-trip through f32 first: this is the value the GPU actually
    // receives via the storage buffer, so the CPU reference must be
    // computed from it too (matters near fract/step thresholds).
    inputValues[i] = Math.fround(input(i));
  }

  const canaryValue = randomCanaryValue();
  const totalRows = instances + 1;
  const canaryRow = instances;

  const inputBuffer = new StorageInstancedBufferAttribute(
    Float32Array.from({ length: totalRows * 4 }, (_, k) =>
      k < instances * 4 ? inputValues[k >> 2] : 0,
    ),
    4,
  );
  // Explicit element count avoids the duplicate transform-feedback varying bug
  // in three r0.184-r0.187's WebGL2 fallback (see runner.ts).
  const inputStorage = storageWithCount(inputBuffer, "vec4", totalRows);

  // Output buffers for each storage component family. Only the storage node
  // matching the resolved output type is created/used (an unused storage node
  // breaks backend buffer registration on three r0.185); the others remain
  // inert CPU-side descriptors.
  const floatBuffer = new StorageInstancedBufferAttribute(new Float32Array(totalRows * 4), 4);
  const intBuffer = new StorageInstancedBufferAttribute(new Int32Array(totalRows * 4), 4);
  const uintBuffer = new StorageInstancedBufferAttribute(new Uint32Array(totalRows * 4), 4);
  let floatStorage: StorageBufferNode<"vec4"> | undefined;
  let intStorage: StorageBufferNode<"ivec4"> | undefined;
  let uintStorage: StorageBufferNode<"uvec4"> | undefined;

  // Dedicated float canary buffer so the canary never depends on the resolved
  // output storage family (int/uint outputs use a different buffer type).
  const canaryBuffer = new StorageInstancedBufferAttribute(new Float32Array(totalRows * 4), 4);
  const canaryStorage = storageWithCount(canaryBuffer, "vec4", totalRows);

  // Resolved during shader build by FuzzResultNode.setup.
  let resolvedKind: StorageKind | null = null;
  let resolvedOutputCount = 0;

  const writeOutput = (storageKind: StorageKind, outputCount: number, out: Node) => {
    resolvedKind = storageKind;
    resolvedOutputCount = outputCount;
    const value = storageKind === "float" ? toVec4(out) : padToVec4(out, outputCount, storageKind);

    if (storageKind === "int") {
      intStorage ??= storageWithCount(intBuffer, "ivec4", totalRows);
      intStorage.element(instanceIndex).assign(value);
    } else if (storageKind === "uint") {
      uintStorage ??= storageWithCount(uintBuffer, "uvec4", totalRows);
      uintStorage.element(instanceIndex).assign(value);
    } else {
      floatStorage ??= storageWithCount(floatBuffer, "vec4", totalRows);
      floatStorage.element(instanceIndex).assign(value);
    }
  };

  const renderer = await getRenderer(backend);

  // Bare instanceIndex addressing: the only pattern transform-feedback
  // backends (WebGL2 fallback) support reliably. Last row reserved
  // for canary (see randomCanaryValue() for stale-kernel vulnerability).
  const capture = captureShaderErrors(renderer);
  let actualData: Float32Array | Int32Array | Uint32Array;
  let canaryData: Float32Array;
  try {
    await renderer.computeAsync(
      Fn(() => {
        resolvedKind = null;
        resolvedOutputCount = 0;

        If(instanceIndex.equal(canaryRow), () => {
          canaryStorage.element(instanceIndex).assign(vec4(canaryValue, 0, 0, 0));
        });

        If(instanceIndex.lessThan(instances), () => {
          const out = test(float(inputStorage.element(instanceIndex).x));
          Stack(new FuzzResultNode(out, writeOutput));
        });
      })().compute(totalRows),
    );

    const outputKind = resolvedKind;
    const outputCount = resolvedOutputCount;
    if (outputKind === null || outputCount < 1) {
      throw new Error(
        `gpuFuzzTest "${name}": failed to resolve the output type of the test expression.`,
      );
    }

    // Compute CPU references after type resolution so the expected component
    // count is validated against the real GPU output width. Keep references in
    // f64: storing 32-bit integer expectations in Float32Array would round
    // values like 16777217 down to f32 and hide precision mismatches.
    const expectedValues = new Float64Array(instances * 4);
    for (let i = 0; i < instances; i++) {
      const [a, b, c, d] = padExpected(expected(inputValues[i], i), outputCount);
      expectedValues.set([a, b, c, d], i * 4);
    }

    if (outputKind === "uint") {
      actualData = await readBufferAs(renderer, uintBuffer, Uint32Array);
    } else if (outputKind === "int") {
      actualData = await readBufferAs(renderer, intBuffer, Int32Array);
    } else {
      actualData = await readStorage(renderer, floatBuffer);
    }
    canaryData = await readStorage(renderer, canaryBuffer);

    const canaryActual = canaryData[canaryRow * 4];
    if (canaryActual !== canaryValue) {
      const diagnostics = await capture.finish();
      throw new Error(
        `gpuFuzzTest "${name}": the compute kernel never ran (canary mismatch — got ${formatFloat(canaryActual)}, expected ${formatFloat(canaryValue)}). ` +
          `This usually means the shader failed to build (invalid WGSL) ` +
          `and the failure was only reported asynchronously — check the browser console.` +
          (diagnostics ? `\n\nUnderlying shader diagnostics:\n${diagnostics}` : ""),
      );
    }

    // Compare directly against the CPU-side reference array — no GPU roundtrip.
    const expectedData = expectedValues;

    const failures: string[] = [];
    for (let i = 0; i < instances; i++) {
      for (let c = 0; c < 4; c++) {
        const a = actualData[i * 4 + c];
        const e = expectedData[i * 4 + c];
        if (!compare(a, e, tolerance)) {
          failures.push(
            `instance ${i} (input ${formatFloat(inputValues[i])}), component ${c}: ` +
              `${formatFloat(a)} !== ${formatFloat(e)} (tolerance ${describeTolerance(toleranceSpec)})`,
          );
          break;
        }
      }
    }

    if (failures.length > 0) {
      const shown = failures.slice(0, 10);
      const more =
        failures.length > shown.length ? `\n  ...and ${failures.length - shown.length} more` : "";
      throw new Error(
        `gpuFuzzTest "${name}" failed (${failures.length}/${instances} instances):\n` +
          shown.map((f) => `  - ${f}`).join("\n") +
          more,
      );
    }
  } finally {
    await capture.finish();
  }
}

/**
 * Run a deterministic fuzz test across many instances on each requested backend.
 *
 * Inputs are generated on the CPU with `spec.input(i)`, uploaded as floats,
 * and compared against `spec.expected` after GPU readback. Unavailable
 * backends are soft-skipped; if none are available, the test fails.
 *
 * @param name - Test name used in error messages.
 * @param spec - Fuzz specification. See {@link FuzzSpec}.
 * @returns Resolves after all instances pass on every available backend;
 *   rejects on first failure.
 *
 * @example
 * ```ts
 * await gpuFuzzTest('sin²x + cos²x ≈ 1', {
 *   instances: 1024,
 *   input: (i) => (i / 1024) * Math.PI * 2,
 *   test: (x) => sin(x).pow(2).add(cos(x).pow(2)),
 *   expected: () => 1,
 *   tolerance: 1e-6,
 * });
 * ```
 */
export async function gpuFuzzTest(name: string, spec: FuzzSpec): Promise<void> {
  // Validate pure spec input before any GPU work: a bad tolerance or instance
  // count must be reported identically in every environment, including ones
  // where no requested backend is available.
  if (spec === null || typeof spec !== "object") {
    throw new TypeError(
      `[vitest-browser-three] gpuFuzzTest "${name}": spec must be an object, got ${spec === null ? "null" : typeof spec}.`,
    );
  }
  for (const field of ["input", "test", "expected"] as const) {
    if (typeof spec[field] !== "function") {
      throw new TypeError(
        `[vitest-browser-three] gpuFuzzTest "${name}": spec.${field} must be a function, got ${spec[field] === null ? "null" : typeof spec[field]}.`,
      );
    }
  }
  if (!Number.isInteger(spec.instances) || spec.instances < 1) {
    throw new Error(
      `[vitest-browser-three] gpuFuzzTest "${name}": instances must be a positive integer.`,
    );
  }
  const toleranceSpec = resolveTolerance(spec.tolerance);

  await runOnAvailableBackends(
    spec.backends ?? DEFAULT_BACKENDS,
    `gpuFuzzTest "${name}"`,
    (backend) => runFuzzBackend(name, spec, backend, toleranceSpec),
  );
}
