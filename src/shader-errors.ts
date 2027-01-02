/**
 * @internal
 * Capture shader compilation/link diagnostics emitted by three.js during a
 * compute dispatch.
 *
 * WebGPURenderer does not reject `computeAsync()` when a shader fails to build:
 * WebGL2 logs the program/shader info log asynchronously, and WebGPU logs
 * validation errors from `device.popErrorScope().then(...)`. The canary check
 * catches the resulting "kernel never ran" state, but without these diagnostics
 * the failure gave no clue about the actual shader error.
 */
import type { WebGPURenderer } from "three/webgpu";

export interface ShaderErrorCapture {
  /** Collected, deduplicated diagnostics. */
  readonly diagnostics: readonly string[];
  /**
   * Restore hooks and resolve to the formatted diagnostics (idempotent).
   *
   * Pass `waitForDiagnostics: false` when the caller already knows the kernel
   * ran (e.g. the canary matched): shader diagnostics are only emitted on
   * failure, so skipping the flush avoids idle event-loop turns per test.
   */
  finish: (options?: { waitForDiagnostics?: boolean }) => Promise<string>;
}

type DebugWithShaderError = {
  onShaderError?: ((...args: unknown[]) => void) | null;
};

type ConsoleErrorFn = (...args: unknown[]) => void;
type ShaderErrorHandler = (...args: unknown[]) => void;

interface CaptureState {
  diagnostics: string[];
  seen: Set<string>;
  push: (text: string) => void;
  finished?: Promise<string>;
}

interface RendererHookState {
  previous: ShaderErrorHandler | null;
  wrapper: ShaderErrorHandler;
  captures: Set<CaptureState>;
}

const activeCaptures = new Set<CaptureState>();
const rendererHooks = new WeakMap<WebGPURenderer, RendererHookState>();
// Captured at module evaluation so test runners that install fake timers do not
// prevent the diagnostic flush loop from yielding.
const nativeSetTimeout: typeof setTimeout = globalThis.setTimeout;

let originalConsoleError: ConsoleErrorFn | null = null;
let installedConsoleError: ConsoleErrorFn | null = null;

const SHADER_ERROR_PATTERN =
  /shader error|WGSL|GPUValidationError|pipeline creation failed|error while parsing/i;

function formatConsoleError(args: unknown[]): string {
  return args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" ");
}

function installConsoleHook(state: CaptureState): void {
  activeCaptures.add(state);
  if (installedConsoleError !== null) return;

  originalConsoleError = console.error;
  const delegate = originalConsoleError;
  const wrapper: ConsoleErrorFn = (...args) => {
    const text = formatConsoleError(args);
    if (SHADER_ERROR_PATTERN.test(text)) {
      for (const capture of activeCaptures) capture.push(text);
    }
    delegate(...args);
  };
  installedConsoleError = wrapper;
  console.error = wrapper;
}

function removeConsoleHook(state: CaptureState): void {
  activeCaptures.delete(state);
  if (activeCaptures.size > 0 || installedConsoleError === null) return;

  if (console.error === installedConsoleError) {
    console.error = originalConsoleError ?? console.error;
  }
  installedConsoleError = null;
  originalConsoleError = null;
}

function readWebGLShaderDetail(args: unknown[]): string {
  const [gl, program, vertexShader, fragmentShader] = args as [
    WebGL2RenderingContext | undefined,
    WebGLProgram | undefined,
    WebGLShader | undefined,
    WebGLShader | undefined,
  ];
  if (!gl || !program) return "program failed to link";

  const detail = [
    gl.getProgramInfoLog(program),
    vertexShader ? gl.getShaderInfoLog(vertexShader) : null,
    fragmentShader ? gl.getShaderInfoLog(fragmentShader) : null,
  ]
    .filter(Boolean)
    .join("\n")
    .trim();
  return detail || "program failed to link";
}

function installRendererHook(renderer: WebGPURenderer, state: CaptureState): void {
  const debug = renderer.debug as DebugWithShaderError;
  let hook = rendererHooks.get(renderer);
  if (hook === undefined) {
    const previous = debug.onShaderError ?? null;
    const wrapper: ShaderErrorHandler = (...args) => {
      const detail = readWebGLShaderDetail(args);
      const current = rendererHooks.get(renderer);
      if (current !== undefined) {
        for (const capture of current.captures) {
          capture.push(`WebGL2 shader error: ${detail}`);
        }
      }
      if (typeof previous === "function") {
        previous.apply(debug, args);
      } else {
        // Preserve three.js's default console reporting for interactive debugging.
        (originalConsoleError ?? console.error)(`THREE.WebGLProgram: Shader Error\n${detail}`);
      }
    };
    hook = { previous, wrapper, captures: new Set() };
    rendererHooks.set(renderer, hook);
    debug.onShaderError = wrapper;
  }
  hook.captures.add(state);
}

function removeRendererHook(renderer: WebGPURenderer, state: CaptureState): void {
  const hook = rendererHooks.get(renderer);
  if (hook === undefined) return;

  hook.captures.delete(state);
  if (hook.captures.size > 0) return;

  rendererHooks.delete(renderer);
  const debug = renderer.debug as DebugWithShaderError;
  if (debug.onShaderError === hook.wrapper) {
    debug.onShaderError = hook.previous;
  }
}

function nextEventLoopTurn(): Promise<void> {
  return new Promise((resolve) => {
    nativeSetTimeout.call(globalThis, resolve, 0);
  });
}

/**
 * WebGPU validation/compilation diagnostics arrive after `computeAsync()`
 * resolves, through three.js's async chain:
 * `device.popErrorScope().then(...) -> await module.getCompilationInfo() -> console.error`.
 * Wait for the GPU queue (when available) and then drain a few event-loop turns
 * instead of relying on a single `setTimeout(0)`.
 */
async function waitForPendingDiagnostics(
  renderer: WebGPURenderer,
  state: CaptureState,
): Promise<void> {
  const backend = renderer.backend as unknown as {
    device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } };
  };
  const queue = backend?.device?.queue;
  if (typeof queue?.onSubmittedWorkDone === "function") {
    try {
      await queue.onSubmittedWorkDone();
    } catch {
      // Queue may already be invalid; still drain event-loop turns below.
    }
  }

  const MAX_TURNS = 8;
  let turns = 0;
  let stableTurns = 0;
  let lastCount = 0;
  while (turns < MAX_TURNS) {
    await nextEventLoopTurn();
    turns++;
    const count = state.diagnostics.length;
    if (count > lastCount) {
      lastCount = count;
      stableTurns = 0;
    } else if (count > 0) {
      stableTurns++;
    }
    if (count === 0) {
      if (turns >= 4) break;
    } else if (turns >= 2 && stableTurns >= 2) {
      break;
    }
  }
}

export function captureShaderErrors(renderer: WebGPURenderer): ShaderErrorCapture {
  const state: CaptureState = {
    diagnostics: [],
    seen: new Set<string>(),
    push: (text: string) => {
      const trimmed = text.trim();
      if (trimmed && !state.seen.has(trimmed)) {
        state.seen.add(trimmed);
        state.diagnostics.push(trimmed);
      }
    },
  };

  installConsoleHook(state);
  installRendererHook(renderer, state);

  return {
    diagnostics: state.diagnostics,
    finish: (options) => {
      if (!state.finished) {
        const waitForDiagnostics = options?.waitForDiagnostics ?? true;
        state.finished = (async () => {
          try {
            if (waitForDiagnostics) await waitForPendingDiagnostics(renderer, state);
            return state.diagnostics.join("\n");
          } finally {
            removeRendererHook(renderer, state);
            removeConsoleHook(state);
          }
        })();
      }
      return state.finished;
    },
  };
}
