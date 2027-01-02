import { describe, it, expect } from "vitest";
import { captureShaderErrors } from "../../src/shader-errors.ts";

type CaptureRenderer = Parameters<typeof captureShaderErrors>[0];

describe("shader error capture", () => {
  it("restores hooks for overlapping captures", async () => {
    const originalConsoleError = console.error;
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    const renderer = {
      debug,
      backend: {},
    } as unknown as CaptureRenderer;

    const first = captureShaderErrors(renderer);
    const second = captureShaderErrors(renderer);
    console.error("shader error: overlap test");
    await first.finish();
    expect(console.error).not.toBe(originalConsoleError);
    await second.finish();
    expect(console.error).toBe(originalConsoleError);
    expect(debug.onShaderError).toBeNull();
  });

  it("waits for asynchronously delivered diagnostics", async () => {
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    const renderer = {
      debug,
      backend: {},
    } as unknown as CaptureRenderer;
    const capture = captureShaderErrors(renderer);
    setTimeout(() => {
      console.error("WebGPURenderer: Async compute pipeline creation failed: WGSL invalid");
    }, 0);
    const diagnostics = await capture.finish();
    expect(diagnostics).toMatch(/pipeline creation failed.*WGSL/i);
    expect(debug.onShaderError).toBeNull();
  });

  it("surfaces WebGPU validation errors from its device error scope", async () => {
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    let pushed = 0;
    let popped = 0;
    const device = {
      pushErrorScope: (filter: string) => {
        expect(filter).toBe("validation");
        pushed++;
      },
      popErrorScope: async () => {
        popped++;
        return { message: "createComputePipeline: WGSL parse error" };
      },
    };
    const renderer = {
      debug,
      backend: { device },
    } as unknown as CaptureRenderer;
    const capture = captureShaderErrors(renderer);
    const diagnostics = await capture.finish();
    expect(pushed).toBe(1);
    expect(popped).toBe(1);
    expect(diagnostics).toMatch(/WebGPU validation error: createComputePipeline: WGSL parse error/);
  });

  it("pushes one device error scope for overlapping captures", async () => {
    const debug: { onShaderError?: ((...args: unknown[]) => void) | null } = {
      onShaderError: null,
    };
    let pushes = 0;
    let pops = 0;
    const device = {
      pushErrorScope: () => {
        pushes++;
      },
      popErrorScope: async () => {
        pops++;
        return null;
      },
    };
    const renderer = {
      debug,
      backend: { device },
    } as unknown as CaptureRenderer;
    const first = captureShaderErrors(renderer);
    const second = captureShaderErrors(renderer);
    expect(pushes).toBe(1);
    await first.finish({ waitForDiagnostics: false });
    expect(pops).toBe(1);
    await second.finish({ waitForDiagnostics: false });
    expect(pops).toBe(1);
  });
});
