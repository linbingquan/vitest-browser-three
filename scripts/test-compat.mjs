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
 *   node scripts/test-compat.mjs --vitest 4.0.0 --playwright 1.62.0 --vite 7.0.0 --three 0.184.0
 *   node scripts/test-compat.mjs --vitest 4 --playwright latest
 *   npm run test:compat -- --vitest 5 --playwright latest
 *
 * Versions are installed with `--no-save --no-package-lock`, so package.json
 * and package-lock.json are never touched. Run `npm ci` afterwards to restore
 * the devDependency versions.
 */
import {
  appendSummary,
  installedVersion,
  isCI,
  resolveVersion,
  runNpm,
  runNpx,
} from "./lib/versions.mjs";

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

const VALUE_OPTIONS = new Map([
  ["--vitest", "vitest"],
  ["--playwright", "playwright"],
  ["--vite", "vite"],
  ["--three", "three"],
]);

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
    } else if (arg === "--no-test") {
      options.test = false;
    } else if (arg === "--no-browser") {
      options.browser = false;
    } else {
      const sep = arg.indexOf("=");
      const flag = sep === -1 ? arg : arg.slice(0, sep);
      const key = VALUE_OPTIONS.get(flag);
      if (key === undefined) throw new Error(`Unknown option: ${arg}`);
      const value = sep === -1 ? argv[++i] : arg.slice(sep + 1);
      if (!value) throw new Error(`${flag} requires a value`);
      options[key] = value;
    }
  }

  if (!options.vitest) {
    throw new Error("--vitest <spec> is required (e.g. --vitest 4 or --vitest 4.0.0)");
  }
  return options;
}

function writeSummary(row) {
  const markdown = [
    "## compatibility run",
    "",
    "| vitest | @vitest/browser-playwright | playwright | vite | three | Result | Duration |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    `| ${row.vitest} | ${row.provider} | ${row.playwright ?? "(lock)"} | ${row.vite ?? "(lock)"} | ${row.three ?? "(lock)"} | ${row.ok ? "✅ passed" : `❌ ${row.status}`} | ${row.duration.toFixed(1)}s |`,
    "",
  ].join("\n");
  appendSummary(markdown);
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
  const versions = {
    vitest: vitestVersion,
    provider: providerVersion,
    playwright: playwrightVersion,
    vite: viteVersion,
    three: threeVersion,
  };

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
  const duration = () => (performance.now() - startedAt) / 1000;
  const fail = (status) => {
    writeSummary({ ...versions, ok: false, status, duration: duration() });
    process.exitCode = 1;
  };

  if (runNpm(installArgs).status !== 0) {
    fail("install failed");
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
      fail("version mismatch");
      return;
    }
  }

  if (options.browser) {
    const browserArgs = ["playwright", "install", "chromium"];
    if (isCI) browserArgs.push("--with-deps");
    if (runNpx(browserArgs).status !== 0) {
      fail("browser install failed");
      return;
    }
  }

  let status = "passed";
  if (options.test) {
    for (const script of ["typecheck", "test:ci"]) {
      const result = runNpm(["run", script]);
      if (result.status !== 0) {
        status = `${script} failed (exit ${result.status})`;
        break;
      }
    }
  }

  const ok = status === "passed";
  writeSummary({ ...versions, ok, status, duration: duration() });
  if (!ok) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
