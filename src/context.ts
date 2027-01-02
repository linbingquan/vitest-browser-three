import { WebGPURenderer } from "three/webgpu";

export type BackendName = "webgpu" | "webgl";

const BACKEND_OPTIONS: Record<BackendName, { forceWebGL?: boolean }> = {
  webgpu: {},
  webgl: { forceWebGL: true },
};

export function assertBackend(backend: unknown, context: string): asserts backend is BackendName {
  if (backend !== "webgpu" && backend !== "webgl") {
    throw new Error(
      `[vitest-browser-three] ${context}: unknown backend "${String(backend)}" — expected "webgpu" or "webgl".`,
    );
  }
}

/** @internal One backend's cache slot: its in-flight/ready init promise, or a sticky failure flag. */
interface BackendEntry {
  promise?: Promise<WebGPURenderer>;
  failed?: boolean;
}

// Per-backend renderer caches. A failed init is remembered (`failed`) so
// probes don't retry a backend that can't work in this environment.
/** @internal Per-backend renderer caches. */
const renderers: Record<BackendName, BackendEntry> = {
  webgpu: {},
  webgl: {},
};

/** @internal Exported for library-internal use (e.g. src/index.ts cleanup); not part of the public API. */
export async function getRenderer(backend: BackendName = "webgpu"): Promise<WebGPURenderer> {
  assertBackend(backend, "renderer initialization");
  const entry = renderers[backend];
  if (!entry.promise && !entry.failed) {
    const renderer = new WebGPURenderer({ antialias: false, ...BACKEND_OPTIONS[backend] });
    renderer.debug.checkShaderErrors = true;
    entry.promise = renderer.init().then(() => renderer);
    // Attach a non-rethrowing catch to mark failure and silence unhandled
    // rejection, while preserving the rejected state for the original caller.
    entry.promise.catch(() => {
      entry.failed = true;
    });
  }
  // `entry.failed` is the runtime guard; the `!entry.promise` clause exists only
  // to narrow `entry.promise` to a defined value for the return below.
  if (entry.failed || !entry.promise) {
    throw new Error(
      `[vitest-browser-three] "${backend}" backend is unavailable in this environment.`,
    );
  }
  return entry.promise;
}

/** Probe whether a backend can initialize in this environment. */
export async function isBackendAvailable(backend: BackendName): Promise<boolean> {
  // Validate before the try/catch: an unknown backend name is a caller bug,
  // not an unavailable environment, and must not be swallowed as `false`.
  assertBackend(backend, "isBackendAvailable");
  try {
    await getRenderer(backend);
    return true;
  } catch {
    return false;
  }
}

/**
 * Filter a requested backend list down to those available in the current
 * environment, soft-skipping unavailable backends with a warning. Throws if
 * none are available.
 *
 * @param requested - Backends requested by the test (typically from options or defaults)
 * @param context - Human-readable context for error messages, e.g. `gpuTest "my test"`
 * @returns The list of available backends (non-empty)
 */
export async function resolveAvailableBackends(
  requested: readonly BackendName[],
  context: string,
): Promise<BackendName[]> {
  const available: BackendName[] = [];
  const seen = new Set<BackendName>();
  for (const backend of requested) {
    assertBackend(backend, context);
    if (seen.has(backend)) continue;
    seen.add(backend);
    if (await isBackendAvailable(backend)) {
      available.push(backend);
    } else {
      console.warn(`[vitest-browser-three] ${context}: skipping unavailable "${backend}" backend.`);
    }
  }
  if (available.length === 0) {
    throw new Error(
      `[vitest-browser-three] ${context}: no requested GPU backends are available (requested: ${requested.join(", ")}).`,
    );
  }
  return available;
}

/**
 * @internal
 * Run `run` against each requested backend that is available, tagging any
 * per-backend failure with `[backend: <name>]` (append-only, so message-based
 * assertions keep matching) and preserving the original error as `cause`.
 * Exported for library-internal use; not part of the public API.
 */
export async function runOnAvailableBackends(
  requested: readonly BackendName[],
  context: string,
  run: (backend: BackendName) => Promise<void>,
): Promise<void> {
  const available = await resolveAvailableBackends(requested, context);
  for (const backend of available) {
    try {
      await run(backend);
    } catch (error) {
      // Tag failures with the backend so multi-backend runs are diagnosable;
      // append only, so message-based regex assertions keep matching.
      const suffix = `[backend: ${backend}]`;
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes(suffix)) {
        const wrapped = new Error(`${message}\n(failed on ${suffix})`);
        wrapped.cause = error;
        throw wrapped;
      }
      throw error;
    }
  }
}

export async function disposeRenderer(backend?: BackendName): Promise<void> {
  if (backend !== undefined) {
    assertBackend(backend, "disposeRenderer");
    const entry = renderers[backend];
    if (entry.promise) {
      try {
        const renderer = await entry.promise;
        await renderer.dispose();
      } catch {
        // init or dispose failed; cleanup is best-effort
      }
      delete entry.promise;
      entry.failed = false;
    }
  } else {
    await Promise.all([disposeRenderer("webgpu"), disposeRenderer("webgl")]);
  }
}
