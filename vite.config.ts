import { configDefaults, defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";

const requireBackends = (process.env.REQUIRE_BACKENDS ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

export default defineConfig({
  define: {
    // Exposes REQUIRE_BACKENDS to browser tests; test/backend.test.ts fails if
    // any listed backend is unavailable instead of silently soft-skipping it.
    __REQUIRE_BACKENDS__: JSON.stringify(requireBackends),
  },
  test: {
    // Pure Node tests live in test/unit and run via vitest.unit.config.ts.
    exclude: [...configDefaults.exclude, "test/unit/**"],
    browser: {
      enabled: true,
      headless: true,
      screenshotFailures: false,
      provider: playwright({
        launchOptions: {
          // Default to software rendering (works in restricted containers).
          // Set GPU_RENDER=hw to use the machine's real GPU via ANGLE's
          // Vulkan backend; without it Chrome headless prefers its bundled
          // SwiftShader even when a hardware ICD is available.
          args: [
            "--enable-unsafe-webgpu",
            ...(process.env.GPU_RENDER?.toLowerCase() === "hw"
              ? ["--use-angle=vulkan"]
              : ["--enable-features=Vulkan", "--use-angle=swiftshader"]),
          ],
          // Some dev containers export VK_LOADER_DRIVERS_SELECT=*nvidia*, which
          // hides all non-NVIDIA Vulkan ICDs and breaks ANGLE/SwANGLE init
          // (getContext("webgl2") returns null). Drop the restriction so the
          // loader can find any usable ICD (e.g. mesa lavapipe).
          env: { ...process.env, VK_LOADER_DRIVERS_SELECT: "" },
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
