/**
 * Low-level GPU compute test utilities.
 *
 * These primitives provide full control over the dispatch shape for tests
 * that cannot be expressed as `gpuTest` assertions, specifically those that need:
 * - Multiple workgroups cooperating through shared/atomic memory
 * - Workgroup/subgroup identity checks
 * - Integer-typed buffer readback (Uint32Array, Int32Array)
 *
 * For most TSL expression assertions, use the higher-level `gpuTest` instead.
 */
import type { WebGPURenderer, StorageInstancedBufferAttribute } from "three/webgpu";
import type { BufferAttribute } from "three";
import { readBufferAs } from "./readback.ts";
import { assertBackend, getRenderer, type BackendName } from "./context.ts";
import { captureShaderErrors } from "./shader-errors.ts";

export interface RawComputeTestOptions {
  /**
   * GPU backend to use. Defaults to 'webgpu'.
   */
  backend?: BackendName;

  /**
   * WebGPU feature required by this test (e.g. 'subgroups').
   * If the renderer doesn't report the feature, the test is soft-skipped.
   */
  requiredFeature?: string;
}

/**
 * Context passed to the test callback with the ready-to-use renderer.
 */
export interface RawComputeTestContext {
  renderer: WebGPURenderer;
}

/**
 * Run a raw GPU compute test with full control over dispatch.
 *
 * Unlike `gpuTest` which batches assertions into a single dispatch, this
 * primitive lets the caller:
 * - Build and dispatch compute kernels that **cannot be expressed as `gpuTest`
 *   assertions** (e.g., multiple invocations cooperating through shared/atomic
 *   memory)
 * - Read back the integer-typed buffers that such kernels typically produce
 *   (`Uint32Array`, `Int32Array`)
 * - Check workgroup/subgroup identity values
 *
 * For float assertions, use `gpuTest` / `gpuFuzzTest` — they handle readback,
 * tolerance, and diagnostics end-to-end.
 *
 * The renderer is obtained from the shared cache (same as `gpuTest`).
 *
 * If the backend is unavailable or the required feature is not supported,
 * the test is soft-skipped with a warning (test passes, not fails).
 *
 * **TSL compute dispatch note**: Use `kernel.compute(totalInvocations, [workgroupSize])`
 * inside the callback. The first argument is the **total number of invocations**
 * (not workgroup count). `instanceIndex` ranges from `0` to `totalInvocations - 1`.
 * The optional second argument groups threads into workgroups; omit it or use `[1]`
 * for single-thread-per-workgroup dispatch.
 *
 * **WebGL2 fallback note**: storage writes must use bare `instanceIndex`
 * (`buffer.element(instanceIndex).assign(...)`); constant indices or offsets
 * collapse to slot 0, and atomic operations are WebGPU-only. Shader compile
 * errors are reported as an error rather than silently returning zeroes.
 *
 * @param name - Test name used in skip/failure messages.
 * @param options - Backend and required feature. See {@link RawComputeTestOptions}.
 * @param fn - Callback receiving the ready renderer; may be async.
 * @returns Resolves after the callback completes, or after a soft-skip.
 *
 * @example
 * ```ts
 * it('atomic counter', async () => {
 *   await rawComputeTest('atomic add', { backend: 'webgpu' }, async ({ renderer }) => {
 *     // Build your own TSL kernel and dispatch
 *     await renderer.computeAsync(kernel);
 *     const data = await readUintBuffer(renderer, buffer.value);
 *     expect(data[0]).toBe(42);
 *   });
 * });
 * ```
 */
export function rawComputeTest(
  name: string,
  fn: (ctx: RawComputeTestContext) => Promise<void> | void,
): Promise<void>;
export function rawComputeTest(
  name: string,
  options: RawComputeTestOptions,
  fn: (ctx: RawComputeTestContext) => Promise<void> | void,
): Promise<void>;
export async function rawComputeTest(
  name: string,
  optionsOrFn: RawComputeTestOptions | ((ctx: RawComputeTestContext) => Promise<void> | void),
  maybeFn?: (ctx: RawComputeTestContext) => Promise<void> | void,
): Promise<void> {
  const options = typeof optionsOrFn === "function" ? {} : (optionsOrFn ?? {});
  const fn = typeof optionsOrFn === "function" ? optionsOrFn : maybeFn;
  if (typeof fn !== "function") {
    throw new TypeError(
      `[vitest-browser-three] rawComputeTest "${name}": callback must be a function.`,
    );
  }
  const { backend = "webgpu", requiredFeature } = options;
  assertBackend(backend, `rawComputeTest "${name}"`);

  let renderer: WebGPURenderer;
  try {
    renderer = await getRenderer(backend);
  } catch {
    console.warn(
      `[vitest-browser-three] rawComputeTest "${name}": skipping unavailable "${backend}" backend.`,
    );
    return;
  }

  if (requiredFeature !== undefined) {
    // hasFeature may not exist on WebGL fallback renderer
    if (typeof renderer.hasFeature !== "function") {
      console.warn(
        `[vitest-browser-three] rawComputeTest "${name}": skipping — "${backend}" backend does not support feature detection for "${requiredFeature}".`,
      );
      return;
    } else if (!renderer.hasFeature(requiredFeature)) {
      console.warn(
        `[vitest-browser-three] rawComputeTest "${name}": skipping — "${backend}" backend does not support required feature "${requiredFeature}".`,
      );
      return;
    }
  }

  // Unlike gpuTest, rawComputeTest has no canary: a failed kernel simply
  // writes nothing and readback returns a zeroed buffer. Capture three.js's
  // shader diagnostics and reject instead of letting the callback silently
  // assert against stale/zero data.
  const capture = captureShaderErrors(renderer);
  let diagnostics: string;
  try {
    await fn({ renderer });
    diagnostics = await capture.finish();
  } catch (error) {
    diagnostics = await capture.finish();
    if (diagnostics) {
      throw new Error(
        `[vitest-browser-three] rawComputeTest "${name}": shader compilation failed:\n${diagnostics}`,
        { cause: error },
      );
    }
    throw error;
  }
  if (diagnostics) {
    throw new Error(
      `[vitest-browser-three] rawComputeTest "${name}": shader compilation failed:\n${diagnostics}`,
    );
  }
}

/**
 * Read back a storage buffer as Uint32Array.
 *
 * Use this for buffers declared with `uint` type in TSL storage definitions.
 * Unlike `readStorage` which returns Float32Array, this preserves integer
 * values exactly.
 *
 * **Important**: Pass `buffer.value` (the `StorageInstancedBufferAttribute`),
 * not the TSL node returned by `instancedArray()` / `storage()` / `.toAtomic()`.
 * Create the storage node via `instancedArray(count, 'uint')` or
 * `storage(new StorageInstancedBufferAttribute(array, itemSize), 'uint', count)`:
 * passing a bare TypedArray to `storage()` leaves `.value` as a TypedArray,
 * which cannot be dispatched or read back.
 *
 * **Type note**: The parameter type is intentionally broad (`BufferAttribute`
 * | `StorageInstancedBufferAttribute`) because three.js's `storage()` node
 * declares `.value` as the base class. A runtime `instanceof` check rejects
 * non-storage attributes with a clear error, so callers do not need to cast.
 *
 * @param renderer - The WebGPURenderer instance
 * @param buffer - Storage buffer attribute whose data is read back.
 * @returns Promise resolving to Uint32Array containing the buffer data
 *
 * @example
 * ```ts
 * const buffer = instancedArray(1, 'uint');
 * // ... dispatch compute kernel that modifies buffer ...
 * const data = await readUintBuffer(renderer, buffer.value);
 * expect(data[0]).toBe(123);
 * ```
 */
export async function readUintBuffer(
  renderer: WebGPURenderer,
  buffer: StorageInstancedBufferAttribute | BufferAttribute,
): Promise<Uint32Array> {
  return readBufferAs(renderer, buffer, Uint32Array);
}

/**
 * Read back a storage buffer as Int32Array.
 *
 * Use this for buffers declared with `int` type in TSL storage definitions.
 * Unlike `readStorage` which returns Float32Array, this preserves signed
 * integer values exactly.
 *
 * **Important**: Pass `buffer.value` (the `StorageInstancedBufferAttribute`),
 * not the TSL node returned by `instancedArray()` / `storage()` / `.toAtomic()`.
 * Create the storage node via `instancedArray(count, 'int')` or
 * `storage(new StorageInstancedBufferAttribute(array, itemSize), 'int', count)`:
 * passing a bare TypedArray to `storage()` leaves `.value` as a TypedArray,
 * which cannot be dispatched or read back.
 *
 * **Type note**: The parameter type is intentionally broad (`BufferAttribute`
 * | `StorageInstancedBufferAttribute`) because three.js's `storage()` node
 * declares `.value` as the base class. A runtime `instanceof` check rejects
 * non-storage attributes with a clear error, so callers do not need to cast.
 *
 * @param renderer - The WebGPURenderer instance
 * @param buffer - Storage buffer attribute whose data is read back.
 * @returns Promise resolving to Int32Array containing the buffer data
 *
 * @example
 * ```ts
 * const buffer = instancedArray(1, 'int');
 * // ... dispatch compute kernel that modifies buffer ...
 * const data = await readIntBuffer(renderer, buffer.value);
 * expect(data[0]).toBe(-1);
 * ```
 */
export async function readIntBuffer(
  renderer: WebGPURenderer,
  buffer: StorageInstancedBufferAttribute | BufferAttribute,
): Promise<Int32Array> {
  return readBufferAs(renderer, buffer, Int32Array);
}
