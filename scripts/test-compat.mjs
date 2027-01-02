#!/usr/bin/env node
/**
 * Run typecheck + the browser test suite against one Vitest / Playwright /
 * three.js combination.
 *
 * `@vitest/browser-playwright` and `@vitest/browser` declare an exact-version
 * peer/dependency on `vitest`, so the provider version is derived from the
 * resolved `vitest` version instead of being passed separately.
 *
 * Local usage:
 *   node scripts/test-compat.mjs --vitest 4.0.0 --playwright 1.62.0 --vite 7 --three 0.184.0
 *   node scripts/test-compat.mjs --vitest 4 --playwright latest
 *   npm run test:compat -- --vitest 5 --playwright latest
 *
 * Versions are installed with `--no-save --no-package-lock`, so package.json
 * and package-lock.json are never touched. Run `npm ci` afterwards to restore
 * the devDependency versions.
 */
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";
const isCI = Boolean(process.env.CI);

function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function runCommand(command, args, { capture = false } = {}) {
  return spawnSync(command, args, {
    cwd: root,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    env: process.env,
  });
}

function runNpm(args, options) {
  return runCommand(npmCommand, args, options);
}

function runNpx(args, options) {
  return runCommand(npxCommand, args, options);
}

function resolveVersion(pkg, spec) {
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

function installedVersion(pkg) {
  const manifest = path.join(root, "node_modules", pkg, "package.json");
  if (!existsSync(manifest)) return null;
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}

function printHelp() {
  console.log(`Usage: node scripts/test-compat.mjs --vitest <spec> [options]

Options:
  --vitest <spec>     Vitest version or range (resolved to the highest match)
  --playwright <spec> Playwright version or range (default: keep devDependency)
  --vite <spec>       Vite version or range (default: keep devDependency)
  --three <spec>      three.js version or range (default: keep devDependency)
  --no-test           Install and verify versions only; skip typecheck + tests
  --no-browser        Do not install the matching Playwright chromium browser
  -h, --help          Show this help

Environment:
  CI=1                Install chromium with OS dependencies (--with-deps)
`);
}

function parseArgs(argv) {
  const options = {
    vitest: null,
    playwright: null,
    vite: null,
    three: null,
    test: true,
    browser: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      printHelp();
      process.exit(0);
    } else if (
      arg === "--vitest" ||
      arg === "--playwright" ||
      arg === "--vite" ||
      arg === "--three"
    ) {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} requires a value`);
      options[arg.slice(2)] = value;
    } else if (arg.startsWith("--vitest=")) {
      options.vitest = arg.slice("--vitest=".length);
    } else if (arg.startsWith("--playwright=")) {
      options.playwright = arg.slice("--playwright=".length);
    } else if (arg.startsWith("--vite=")) {
      options.vite = arg.slice("--vite=".length);
    } else if (arg.startsWith("--three=")) {
      options.three = arg.slice("--three=".length);
    } else if (arg === "--no-test") {
      options.test = false;
    } else if (arg === "--no-browser") {
      options.browser = false;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!options.vitest) {
    throw new Error("--vitest <spec> is required (e.g. --vitest 4 or --vitest 4.0.0)");
  }
  return options;
}

function writeSummary(row) {
  const lines = [
    "## compatibility run",
    "",
    "| vitest | @vitest/browser-playwright | playwright | vite | three | Result | Duration |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    `| ${row.vitest} | ${row.provider} | ${row.playwright ?? "(lock)"} | ${row.vite ?? "(lock)"} | ${row.three ?? "(lock)"} | ${row.ok ? "✅ passed" : `❌ ${row.status}`} | ${row.duration.toFixed(1)}s |`,
    "",
  ];
  const markdown = lines.join("\n");
  console.log(`\n${markdown}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));

  const baselineVitest = installedVersion("vitest");
  if (!baselineVitest) {
    throw new Error("vitest is not installed. Run `npm ci` first.");
  }

  // The provider and @vitest/browser must match vitest exactly; other
  // packages are optional overrides on top of the installed lockfile.
  const vitestVersion = resolveVersion("vitest", options.vitest);
  const providerVersion = resolveVersion("@vitest/browser-playwright", vitestVersion);
  const browserVersion = resolveVersion("@vitest/browser", providerVersion);
  const playwrightVersion = options.playwright
    ? resolveVersion("playwright", options.playwright)
    : null;
  const viteVersion = options.vite ? resolveVersion("vite", options.vite) : null;
  const threeVersion = options.three ? resolveVersion("three", options.three) : null;

  console.log("Compatibility versions to test:");
  console.log(`  vitest:                       ${vitestVersion} (installed: ${baselineVitest})`);
  console.log(`  @vitest/browser-playwright:   ${providerVersion}`);
  console.log(`  @vitest/browser:              ${browserVersion}`);
  if (playwrightVersion) console.log(`  playwright:                   ${playwrightVersion}`);
  if (viteVersion) console.log(`  vite:                         ${viteVersion}`);
  if (threeVersion) console.log(`  three:                        ${threeVersion}`);

  const installArgs = [
    "install",
    "--no-save",
    "--no-package-lock",
    "--no-audit",
    "--no-fund",
    `vitest@${vitestVersion}`,
    `@vitest/browser-playwright@${providerVersion}`,
  ];
  if (playwrightVersion) installArgs.push(`playwright@${playwrightVersion}`);
  if (viteVersion) installArgs.push(`vite@${viteVersion}`);
  if (threeVersion) installArgs.push(`three@${threeVersion}`);

  const startedAt = performance.now();
  const install = runNpm(installArgs);
  if (install.status !== 0) {
    writeSummary({
      vitest: vitestVersion,
      provider: providerVersion,
      playwright: playwrightVersion,
      vite: viteVersion,
      three: threeVersion,
      ok: false,
      status: "install failed",
      duration: (performance.now() - startedAt) / 1000,
    });
    process.exitCode = 1;
    return;
  }

  const expected = [
    ["vitest", vitestVersion],
    ["@vitest/browser-playwright", providerVersion],
    ["@vitest/browser", providerVersion],
  ];
  if (playwrightVersion) expected.push(["playwright", playwrightVersion]);
  if (viteVersion) expected.push(["vite", viteVersion]);
  if (threeVersion) expected.push(["three", threeVersion]);

  for (const [pkg, version] of expected) {
    const actual = installedVersion(pkg);
    if (actual !== version) {
      console.error(`Expected ${pkg}@${version} after install, but found ${pkg}@${actual}.`);
      writeSummary({
        vitest: vitestVersion,
        provider: providerVersion,
        playwright: playwrightVersion,
        vite: viteVersion,
        three: threeVersion,
        ok: false,
        status: "version mismatch",
        duration: (performance.now() - startedAt) / 1000,
      });
      process.exitCode = 1;
      return;
    }
  }

  if (options.browser) {
    const browserArgs = ["playwright", "install", "chromium"];
    if (isCI) browserArgs.push("--with-deps");
    const browserInstall = runNpx(browserArgs);
    if (browserInstall.status !== 0) {
      writeSummary({
        vitest: vitestVersion,
        provider: providerVersion,
        playwright: playwrightVersion,
        vite: viteVersion,
        three: threeVersion,
        ok: false,
        status: "browser install failed",
        duration: (performance.now() - startedAt) / 1000,
      });
      process.exitCode = 1;
      return;
    }
  }

  let ok = true;
  let status = "passed";
  if (options.test) {
    for (const script of ["typecheck", "test"]) {
      const result = runNpm(["run", script]);
      if (result.status !== 0) {
        ok = false;
        status = `${script} failed (exit ${result.status})`;
        break;
      }
    }
  }

  writeSummary({
    vitest: vitestVersion,
    provider: providerVersion,
    playwright: playwrightVersion,
    vite: viteVersion,
    three: threeVersion,
    ok,
    status,
    duration: (performance.now() - startedAt) / 1000,
  });
  if (!ok) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
