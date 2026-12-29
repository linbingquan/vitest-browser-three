# Contributing

## Development Setup

```bash
npm install     # install dependencies
npm run check   # format + lint
npm run test    # browser-mode tests (requires playwright chromium)
```

## Testing conventions

Tests that import from the default entry (`../src/index.ts`) get per-file GPU
renderer cleanup automatically — the entry registers `afterAll(disposeRenderer)`
on import. Do **not** add hand-written `afterAll` blocks in those files.

Manual cleanup is only needed when importing from the side-effect-free
`vitest-browser-three/pure`: either register `afterAll(disposeRenderer)`
yourself or use a Vitest setup file (see the Cleanup section in README.md).

## Release process

Releases are published automatically by `.github/workflows/publish.yml`
using npm trusted publishing (OIDC) — no npm token is involved.

1. Finalize the changelog on `main`: rename `## [Unreleased]` in
   `CHANGELOG.md` to `## [X.Y.Z] - YYYY-MM-DD` (leave a fresh empty
   `[Unreleased]` on top) and commit.
2. Bump, tag, and push from `main`:

   ```bash
   npm run release   # bumpp: bumps package.json, commits, tags vX.Y.Z, pushes
   ```

3. The tag push triggers `publish.yml`: it validates the tag (semver format,
   matches package.json, on main, version not yet published), runs the full
   quality gate (format, lint, typecheck, browser-mode tests), publishes to
   npm with provenance, and creates the GitHub Release from the CHANGELOG
   section (plus a Full Changelog compare link).

Notes:

- Never reuse or move a published tag; bump a new version instead.
- If a run fails after `npm publish` succeeded, re-run the failed job: the
  workflow skips publishing and completes the GitHub Release.
- The filename `publish.yml` is registered with npm trusted publishing
  (`npm trust list vitest-browser-three`); renaming the file breaks publishing.
