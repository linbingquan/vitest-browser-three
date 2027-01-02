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
  /** Restore hooks and resolve to the formatted diagnostics (idempotent). */
  finish: () => Promise<string>;
}

type DebugWithShaderError = {
  onShaderError?: ((...args: unknown[]) => void) | null;
};

export function captureShaderErrors(renderer: WebGPURenderer): ShaderErrorCapture {
  const diagnostics: string[] = [];
  const seen = new Set<string>();
  const push = (text: string) => {
    const trimmed = text.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      diagnostics.push(trimmed);
    }
  };

  const debug = renderer.debug as DebugWithShaderError;
  const previousOnShaderError = debug.onShaderError ?? null;
  const originalConsoleError = console.error;

  debug.onShaderError = (...args: unknown[]) => {
    const [gl, program, vertexShader, fragmentShader] = args as [
      WebGL2RenderingContext,
      WebGLProgram,
      WebGLShader,
      WebGLShader,
    ];
    const detail = [
      gl.getProgramInfoLog(program),
      gl.getShaderInfoLog(vertexShader),
      gl.getShaderInfoLog(fragmentShader),
    ]
      .filter(Boolean)
      .join("\n")
      .trim();
    push(`WebGL2 shader error: ${detail || "program failed to link"}`);
    // Preserve three.js's default console reporting for interactive debugging.
    originalConsoleError(`THREE.WebGLProgram: Shader Error\n${detail}`);
  };

  console.error = (...args: unknown[]) => {
    const text = args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" ");
    if (
      /shader error|WGSL|GPUValidationError|pipeline creation failed|error while parsing/i.test(
        text,
      )
    ) {
      push(text);
    }
    originalConsoleError(...args);
  };

  let finished: Promise<string> | undefined;
  return {
    diagnostics,
    finish: () => {
      if (!finished) {
        finished = (async () => {
          // WebGPU validation errors are delivered asynchronously after
          // computeAsync() resolves; give those callbacks a turn to flush.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          debug.onShaderError = previousOnShaderError;
          console.error = originalConsoleError;
          return diagnostics.join("\n");
        })();
      }
      return finished;
    },
  };
}
