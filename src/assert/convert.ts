/**
 * @internal
 * Type conversion utilities for TSL nodes.
 */

import type { Node, TypedArray } from "three/webgpu";
import { float, int, uint, ivec4, uvec4, vec2, vec3, vec4, mat3, mat4 } from "three/tsl";
import type { NodeWithSwizzles, NodeWithToVar, NodeWithToVec4 } from "../three-internals.ts";
import { SWIZZLE, type Tuple9, type Tuple16 } from "./constants.ts";

/**
 * Convert any scalar/vector TSL node to vec4 by calling its own toVec4()
 * method (used by gpuFuzzTest, which doesn't need builder-time type
 * resolution). Both sides of an assertion go through the exact same
 * conversion, so padding/broadcast components always match.
 */
export function toVec4(node: Node): Node {
  const n = node as unknown as NodeWithToVec4;
  if (typeof n.toVec4 !== "function") {
    throw new Error(
      `[vitest-browser-three] Unsupported node for GPU assertion: only scalar/vector nodes are supported (got ${node.constructor?.name ?? typeof node}).`,
    );
  }
  return n.toVec4();
}

export function isNode(value: unknown): value is Node {
  return value != null && (value as { isNode?: boolean }).isNode === true;
}

/** Storage component family for a resolved assertion type. */
export type StorageKind = "float" | "int" | "uint";

/**
 * Classify a resolved TSL type into the storage component family needed for
 * exact 32-bit integer handling. Covers scalar and vector integer types
 * (`int`/`ivec2..4`, `uint`/`uvec2..4`); `color` behaves as `vec3`.
 */
export function storageKindOf(type: string): StorageKind {
  const normalized = type === "color" ? "vec3" : type;
  if (normalized === "int" || normalized.startsWith("ivec")) return "int";
  if (normalized === "uint" || normalized.startsWith("uvec")) return "uint";
  return "float";
}

/** Build a vec4/ivec4/uvec4 node from four component nodes. */
function makeVec4(kind: StorageKind, components: [Node, Node, Node, Node]): Node {
  if (kind === "int") {
    return ivec4(
      components[0] as Node<"int">,
      components[1] as Node<"int">,
      components[2] as Node<"int">,
      components[3] as Node<"int">,
    );
  }
  if (kind === "uint") {
    return uvec4(
      components[0] as Node<"uint">,
      components[1] as Node<"uint">,
      components[2] as Node<"uint">,
      components[3] as Node<"uint">,
    );
  }
  return vec4(
    components[0] as Node<"float">,
    components[1] as Node<"float">,
    components[2] as Node<"float">,
    components[3] as Node<"float">,
  );
}

/**
 * Zero-pad a value node with `count` meaningful components out to a vec4 so
 * it can be written with a single .assign().
 *
 * Padding follows three.js semantics: vec2 → (x, y, 0, 1), vec3 → (x, y, z, 1),
 * scalar broadcasts all four components. Integer/unsigned storage uses the
 * matching ivec4/uvec4 component family so 32-bit integers never round-trip
 * through f32 (which would silently collapse values above 2^24).
 */
export function padToVec4(value: Node, count: number, kind: StorageKind = "float"): Node {
  if (count < 1 || count > 4) {
    throw new Error(`[vitest-browser-three] padToVec4: count must be 1-4, got ${count}`);
  }
  const pad = (n: number): Node => (kind === "int" ? int(n) : kind === "uint" ? uint(n) : float(n));

  if (count === 1) {
    // Scalar broadcasts all four components (matches node.toVec4() semantics).
    return makeVec4(kind, [value, value, value, value]);
  }
  if (count === 4) return value;

  const sw = value as unknown as NodeWithSwizzles;
  const components: Node[] = [];
  for (let i = 0; i < 4; i++) {
    if (i < count) {
      components.push(sw[SWIZZLE[i] as keyof NodeWithSwizzles]);
    } else if (count === 2) {
      // vec2 padding: z=0, w=1 (matches three.js toVec4 semantics)
      components.push(i === 2 ? pad(0) : pad(1));
    } else if (count === 3) {
      // vec3 padding: w=1 (matches three.js toVec4 semantics)
      components.push(pad(1));
    } else {
      components.push(pad(0));
    }
  }
  return makeVec4(kind, components as [Node, Node, Node, Node]);
}

/** Convert a CPU-side constant into a TSL constant node (scalar/vector/matrix). */
export function cpuToNode(value: number | number[] | TypedArray): Node {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(
        `[vitest-browser-three] expected value must be a finite number, got ${value}`,
      );
    }
    return float(value);
  }
  if (value == null || typeof value !== "object" || !("length" in value)) {
    throw new Error(
      `[vitest-browser-three] expected value must be a number, array, or TypedArray, got ${value === null ? "null" : typeof value}.`,
    );
  }
  // Array.from densifies sparse arrays so holes surface as `undefined`
  // instead of being skipped by Array#some/every.
  const arr = Array.from(value as ArrayLike<number>);
  for (let i = 0; i < arr.length; i++) {
    const n = arr[i];
    if (typeof n !== "number" || !Number.isFinite(n)) {
      throw new Error(
        `[vitest-browser-three] expected value must contain only finite numbers (component ${i} is ${String(n)}).`,
      );
    }
  }
  switch (arr.length) {
    case 1:
      return float(...arr);
    case 2:
      return vec2(...arr);
    case 3:
      return vec3(...arr);
    case 4:
      return vec4(...arr);
    case 9:
      // arr is length-checked above; the tuple assertion preserves the
      // current (TSL/GLSL column-major) argument order exactly.
      return mat3(...(arr as Tuple9));
    case 16:
      return mat4(...(arr as Tuple16));
    default:
      throw new Error(
        `[vitest-browser-three] expected value must have 1-4 (vector) or 9/16 (matrix) components, got ${arr.length}`,
      );
  }
}

/** Force evaluation of a TSL expression into a variable (node.toVar()). */
export function toVar(node: Node): Node {
  const n = node as unknown as NodeWithToVar;
  if (typeof n.toVar !== "function") {
    throw new Error(
      `[vitest-browser-three] Unsupported node for GPU assertion: node has no toVar() method (got ${node.constructor?.name ?? typeof node}).`,
    );
  }
  return n.toVar();
}
