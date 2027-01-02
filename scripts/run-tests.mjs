#!/usr/bin/env node
/**
 * Strict test entry point for CI and the compatibility matrices.
 *
 * Runs the pure Node unit tests first, then the browser suite with a JSON
 * reporter, and fails when any test was skipped without being listed in
 * ALLOWED_SKIPS. A skipped GPU test usually means the required backend is
 * missing (or an `it.skipIf(...)` silently disabled coverage), which used to
 * leave CI green without exercising the WebGPU/WebGL2 paths.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { root, runNpm, runNpx } from "./lib/versions.mjs";

// Tests that are expected to be skipped even in a fully capable environment.
// Keep this list short; every entry needs a reason that cannot be expressed
// as a normal assertion.
const ALLOWED_SKIPS = [
  // Symmetric counterpart of the WebGPU-only suite: this test only makes
  // sense when WebGPU is unavailable.
  /^rawComputeTest when WebGPU is unavailable > soft-skips without throwing$/,
];

function formatTestLabel(assertion) {
  return [...(assertion.ancestorTitles ?? []), assertion.title].filter(Boolean).join(" > ");
}

function isAllowedSkip(label) {
  return ALLOWED_SKIPS.some((pattern) => pattern.test(label));
}

function main() {
  // Strict entry point: require both supported backends by default so a
  // missing WebGPU/WebGL2 cannot silently soft-skip half of the suite.
  process.env.REQUIRE_BACKENDS ??= "webgpu,webgl";

  const unit = runNpm(["run", "test:unit"]);
  if (unit.status !== 0) {
    process.exitCode = unit.status ?? 1;
    return;
  }

  const reportDir = mkdtempSync(path.join(tmpdir(), "vitest-browser-three-"));
  const reportPath = path.join(reportDir, "report.json");
  try {
    const result = runNpx([
      "vitest",
      "run",
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${reportPath}`,
    ]);

    let report;
    try {
      report = JSON.parse(readFileSync(reportPath, "utf8"));
    } catch {
      console.error("[vitest-browser-three] Failed to read the Vitest JSON report.");
      process.exitCode = result.status === 0 ? 1 : result.status;
      return;
    }

    const skipped = [];
    for (const file of report.testResults ?? []) {
      for (const assertion of file.assertionResults ?? []) {
        if (assertion.status === "passed" || assertion.status === "failed") continue;
        skipped.push({
          file: path.relative(root, file.name),
          fullName: formatTestLabel(assertion),
        });
      }
    }
    const unexpected = skipped.filter((entry) => !isAllowedSkip(entry.fullName));

    if (unexpected.length > 0) {
      console.error("");
      console.error(
        `[vitest-browser-three] ${unexpected.length} skipped test(s) are not allowed by scripts/run-tests.mjs:`,
      );
      for (const entry of unexpected) {
        console.error(`  - ${entry.file} > ${entry.fullName}`);
      }
      console.error(
        "A skipped GPU test usually means WebGPU/WebGL2 is unavailable (or a test was silently " +
          "disabled). Run with working backends (CI installs Chromium with --with-deps), or add " +
          "an entry with a reason to ALLOWED_SKIPS if the skip is intentional.",
      );
    }

    const emptyRun = (report.numTotalTests ?? 0) === 0;
    if (emptyRun) {
      console.error("[vitest-browser-three] No browser tests were executed (empty report).");
    }

    const ok = result.status === 0 && unexpected.length === 0 && !emptyRun;
    if (!ok) {
      process.exitCode = result.status !== 0 ? result.status : 1;
    }
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
