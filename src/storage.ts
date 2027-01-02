import { storage } from "three/tsl";
import type { StorageBufferNode, StorageInstancedBufferAttribute } from "three/webgpu";

/** Storage component families used by the library's internal buffers. */
export type StorageType = "vec4" | "ivec4" | "uvec4";

/**
 * Create a storage node with an explicit element count.
 *
 * three.js r0.184–r0.187's WebGL2 fallback registers duplicate transform-feedback
 * varyings for storage nodes created without a count (the upstream fix landed in
 * r0.188). r0.188 no longer declares the third parameter in `@types/three` but
 * still accepts it at runtime, so this wrapper keeps call sites typed while
 * passing the count through for older three.js releases. Platform details and
 * the unused-storage-node quirk live in docs/DECISIONS.md.
 */
export function storageWithCount<T extends StorageType>(
  buffer: StorageInstancedBufferAttribute,
  type: T,
  count: number,
): StorageBufferNode<T> {
  return (
    storage as unknown as (
      buffer: StorageInstancedBufferAttribute,
      type: T,
      count: number,
    ) => StorageBufferNode<T>
  )(buffer, type, count);
}
