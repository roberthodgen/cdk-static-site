# npm Release Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish a tested npm package and create a GitHub Release when a matching version tag is pushed.

**Architecture:** A small release metadata script validates the tag and emits stable/prerelease outputs for a GitHub Actions workflow. The workflow tests, builds, inspects and publishes the package with npm OIDC, then creates the corresponding GitHub Release.

**Tech Stack:** GitHub Actions, Node.js, npm, TypeScript, Node's built-in test runner, GitHub CLI.

**Spec:** `docs/superpowers/specs/2026-12-29-npm-release-design.md`

## Global Constraints

- Trigger on pushed `v*` tags; require the tag to equal `v` plus the package version.
- Use a GitHub-hosted runner, Node >=22.14.0, npm >=11.5.1, no release dependency cache, and GitHub environment `npm`.
- Publish to npm with trusted publishing; do not use a long-lived publish token.
- Stable versions use npm `latest`; prereleases use `next` and GitHub prerelease status.
- Run `npm ci`, tests, build and package inspection before publishing; create the GitHub Release only after successful publication.
- Do not create commits, push tags, publish packages, or modify external settings without explicit instruction.

## Review Focus

- Tag and package version differ: fail before publishing (Task 1).
- Invalid SemVer including leading-zero numeric identifiers: fail (Task 1).
- Prerelease identifiers and build metadata: classify by the prerelease component, not by incidental punctuation (Task 1).
- npm publication succeeds but release creation fails: document recovery without republishing (Task 2).
- An unpublished package cannot yet configure package-level OIDC trust: document first-publish bootstrap and subsequent new version (Task 2).

---

### Task 1: Validate release metadata

**Files:**
- Create: `scripts/release-metadata.cjs`
- Create: `test/release-metadata.test.cjs`

**Interfaces:**
- Consumes: `GITHUB_REF_NAME` environment variable and the `version` field in the root `package.json`; `GITHUB_OUTPUT` names an output file when running in Actions.
- Produces: on success append `npm_tag=latest` or `npm_tag=next` and `prerelease=false` or `prerelease=true` to `GITHUB_OUTPUT`; on validation failure exit nonzero with a diagnostic. Make the validation function importable for tests without running the CLI.

- [ ] **Step 1: Write failing tests**

Use `node:test` and `node:assert/strict` to test an exported `releaseMetadata(tag, version)` function. Assert `v0.1.0` / `0.1.0` yields `{ npmTag: 'latest', prerelease: false }`; `v0.2.0-beta.1` / `0.2.0-beta.1` yields `{ npmTag: 'next', prerelease: true }`; `v1.2.3+build.7` is stable; and `v1.2.3-rc.1+build.7` is a prerelease. Assert mismatched tags, missing `v`, `v01.2.3`, `v1.2.3-01`, and `v1.2` throw. Add a CLI subprocess test checking the exact output file lines and a nonzero exit for a mismatch.

- [ ] **Step 2: Confirm the tests fail**

Run `node --test test/release-metadata.test.cjs`. Expected: failure because `scripts/release-metadata.cjs` does not exist.

- [ ] **Step 3: Implement metadata validation**

Implement `releaseMetadata(tag, version)` and the CLI in `scripts/release-metadata.cjs`, with strict SemVer 2.0 validation, exact tag equality, and classification based on whether the SemVer prerelease component exists. Use built-in Node APIs only. CLI errors must be diagnostic and nonzero. Write outputs via `GITHUB_OUTPUT` without interpolating tag values into shell code.

- [ ] **Step 4: Verify**

Run `node --test test/release-metadata.test.cjs`; expect all tests to pass.

### Task 2: Wire and document the release

**Files:**
- Create: `.github/workflows/publish.yml`
- Modify: `package.json`
- Modify: `package-lock.json` if the metadata change alters the root lockfile entry
- Modify: `README.md`
- Modify: `AGENT.md`
- Test: `test/release-metadata.test.cjs`

**Interfaces:**
- Consumes: Task 1's `scripts/release-metadata.cjs` and its `npm_tag` and `prerelease` outputs.
- Produces: tag-triggered npm publishing and a generated-notes GitHub Release, plus maintainer setup and recovery instructions.

- [ ] **Step 1: Add workflow contract checks**

Add tests to `test/release-metadata.test.cjs` that inspect the workflow for the tag trigger, `npm` environment, OIDC and contents permissions, metadata output use for npm dist-tag and prerelease status, and order: metadata validation, `npm ci`, `npm test`, build, pack inspection, npm publish, GitHub Release creation. Check the release command conditionally passes `--prerelease` and that no npm token is configured. Assert the `repository` field resolves to `https://github.com/roberthodgen/cdk-static-site.git`.

- [ ] **Step 2: Confirm contract checks fail**

Run `node --test test/release-metadata.test.cjs`. Expected: workflow/metadata contract tests fail because the release workflow and repository metadata are not yet present.

- [ ] **Step 3: Implement workflow and package metadata**

Add `.github/workflows/publish.yml` with `v*` push trigger, `ubuntu-latest`, `environment: npm`, `contents: write` and `id-token: write`. Use maintained checkout and setup-node actions, Node 24 and an npm version that meets the trusted-publishing minimum, with package-manager caching disabled. Run the Task 1 CLI as an identified step, `npm ci`, `npm test`, `npm run build`, `npm pack --dry-run`, `npm publish --tag` with its output, then `gh release create` with `--generate-notes`, the tag as title, and `--prerelease` only for prereleases. Pass untrusted values through environment variables, not direct shell interpolation. Add the repository field and update the lockfile if required.

- [ ] **Step 4: Document setup and recovery**

Update `README.md` and `AGENT.md` consistently. Describe the manual first publication if the package is absent, confirming npm trusted publisher owner `roberthodgen`, repository `cdk-static-site`, workflow `publish.yml`, environment `npm`, and allowing direct `npm publish`; mention npm's two-day first-publish validation window. Explain bumping package and lockfile, pushing a matching tag, stable versus prerelease dist-tags, GitHub notes, tag protection, and restricting token publication after OIDC verification. Explain that a manually bootstrapped version cannot be republished and that a failed GitHub Release after npm success is recovered by creating the release separately.

- [ ] **Step 5: Validate**

Run `node --test test/release-metadata.test.cjs`, `npm ci`, `npm test`, `npm run build`, and `npm pack --dry-run`; expect success and confirm the package includes runtime JS, type declarations and README. Validate workflow syntax with `actionlint` if installed, otherwise use an available YAML parser and explicitly report the limitation. Install a locally packed tarball into a separate temporary CDK consumer and synthesize it, following `AGENT.md`, where feasible; report any blockers. Inspect `git diff --check` and `git diff` for unintended changes.

- [ ] **Step 6: Report external verification**

Report that real OIDC publication and release creation remain unverified until the maintainer completes npm and GitHub setup and pushes a new version tag. Do not push or publish.
