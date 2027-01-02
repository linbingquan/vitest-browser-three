/**
 * Shared helpers for the version-matrix scripts.
 *
 * Keeps npm invocation, version resolution/installation checks, and GitHub
 * step-summary output in one place so `test-three-versions.mjs` and
 * `test-compat.mjs` stay focused on their own matrices.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
export const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";
export const isCI = Boolean(process.env.CI);

export function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function runCommand(command, args, { capture = false } = {}) {
  return spawnSync(command, args, {
    cwd: root,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    env: process.env,
  });
}

export function runNpm(args, options) {
  return runCommand(npmCommand, args, options);
}

export function runNpx(args, options) {
  return runCommand(npxCommand, args, options);
}

export function resolveVersion(pkg, spec) {
  const result = runNpm(["view", `${pkg}@${spec}`, "version", "--json"], { capture: true });
  if (result.status !== 0) {
    throw new Error(`npm view ${pkg}@${spec} version failed: ${result.stderr.trim()}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error(
      `npm view ${pkg}@${spec} version returned invalid JSON: ${result.stdout.trim()}`,
    );
  }
  const versions = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean);
  if (versions.length === 0) throw new Error(`No version of ${pkg} matches "${spec}"`);
  return versions.sort(compareVersions).at(-1);
}

export function installedVersion(pkg) {
  const manifest = path.join(root, "node_modules", pkg, "package.json");
  if (!existsSync(manifest)) return null;
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}

/** Print a Markdown summary and append it to the GitHub Actions step summary. */
export function appendSummary(markdown) {
  console.log(`\n${markdown}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}
