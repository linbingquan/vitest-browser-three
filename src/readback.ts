import type { WebGPURenderer } from "three/webgpu";
import { StorageInstancedBufferAttribute } from "three/webgpu";
import type { BufferAttribute } from "three";
import type { BackendLike } from "./three-internals.ts";

type TypedArray =
  | Float32Array
  | Uint32Array
  | Int32Array
  | Uint8Array
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint8ClampedArray;

/**
 * @internal
 * Read back the contents of a storage buffer attribute from the GPU.
 *
 * Uses the backend's built-in `getArrayBufferAsync`, which is available on
 * both the WebGPU and WebGL2 backends of WebGPURenderer.
 */
export async function readStorage(
  renderer: WebGPURenderer,
  buffer: StorageInstancedBufferAttribute,
): Promise<Float32Array> {
  return readBufferAs(renderer, buffer, Float32Array);
}

/**
 * @internal
 * Read back a storage buffer as a typed array.
 *
 * Generic helper for consistent buffer readback across different TypedArray types.
 */
export async function readBufferAs<T extends TypedArray>(
  renderer: WebGPURenderer,
  buffer: StorageInstancedBufferAttribute | BufferAttribute,
  TypedArrayConstructor: new (buffer: ArrayBuffer) => T,
): Promise<T> {
  const backend = renderer.backend as unknown as BackendLike;
  if (typeof backend.getArrayBufferAsync !== "function") {
    throw new Error(
      "[vitest-browser-three] Current three.js backend does not provide getArrayBufferAsync(), which is required for buffer readback.",
    );
  }
  // Runtime check replaces the unchecked cast: a non-storage attribute
  // fails with a clear message instead of a cryptic backend error.
  if (!(buffer instanceof StorageInstancedBufferAttribute)) {
    const got = buffer == null ? String(buffer) : (buffer.constructor?.name ?? typeof buffer);
    const view: unknown = buffer;
    const ctor: unknown = TypedArrayConstructor;
    const storageType =
      ctor === Int32Array
        ? "int"
        : ctor === Uint32Array
          ? "uint"
          : ctor === Float32Array
            ? "float"
            : null;
    const createHint =
      storageType === null
        ? `instancedArray(count, type) or storage(new StorageInstancedBufferAttribute(array, itemSize), type, count)`
        : `instancedArray(count, "${storageType}") or storage(new StorageInstancedBufferAttribute(array, itemSize), "${storageType}", count)`;
    const hint = ArrayBuffer.isView(view)
      ? ` A raw ${view instanceof DataView ? "DataView" : "TypedArray"} is not a storage attribute; create one with ${createHint} and pass its .value.`
      : " Pass the StorageInstancedBufferAttribute (node.value), not the TSL node or a plain BufferAttribute.";
    throw new Error(
      `[vitest-browser-three] readBufferAs requires a StorageInstancedBufferAttribute, got ${got}.${hint}`,
    );
  }
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await backend.getArrayBufferAsync(buffer);
  } catch (error) {
    throw new Error(
      `[vitest-browser-three] readBufferAs could not read back the storage buffer — it may not have been dispatched/registered with the renderer yet. ` +
        `Ensure a compute kernel using this buffer has been executed before reading it. ` +
        `(${error instanceof Error ? error.message : String(error)})`,
      { cause: error },
    );
  }
  // Copy the buffer so the returned TypedArray is independent of any future GPU writes.
  return new TypedArrayConstructor(arrayBuffer.slice(0));
}
