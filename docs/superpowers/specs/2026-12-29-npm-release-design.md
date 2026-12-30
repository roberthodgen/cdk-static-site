# npm release automation design

## Goal

Publish `@roberthodgen/cdk-static-site` to npm and create a GitHub Release with generated notes when a matching version tag is pushed. Follow the tag/version check and release conventions in the `ntp-cli` release workflow, while using npm trusted publishing instead of a long-lived publishing token.

## Release flow

Add `.github/workflows/publish.yml`, triggered by pushes of `v*` tags. Check out the tagged commit on a GitHub-hosted runner. Use a Node and npm combination satisfying npm trusted publishing's minimums of Node 22.14.0 and npm 11.5.1, and disable dependency caching for the release job.

Require the tag to equal `v` followed by the version in `package.json`. Reject an invalid semantic version or a mismatch before publishing. Install the locked dependencies with `npm ci`, run the existing tests and build, and inspect the package contents before publication. The existing `prepack` script builds the package when it is packed.

Publish the public scoped package to npm using OIDC. Stable versions use the `latest` npm dist-tag; semantic-version prereleases use `next`. Once publishing succeeds, create a GitHub Release for the tag with generated notes, marking prerelease versions as GitHub prereleases. Do not automatically bump versions or create tags.

Add `repository` metadata to `package.json` identifying `https://github.com/roberthodgen/cdk-static-site.git`, as required for trusted publishing and provenance. Keep the lockfile consistent with package metadata changes when applicable.

## Permissions and setup

Give the publishing job the permissions needed for OIDC and creating releases: `id-token: write` and `contents: write`. Use npm trusted publishing without an npm publish token. The user has configured the trusted publisher to require workflow filename `publish.yml` and GitHub environment `npm`; preserve those exact values. Document the GitHub owner, repository, workflow filename, environment name, and the need to enable direct `npm publish`. GitHub environment protection rules may be configured separately by the maintainer.

The package was not found on the npm registry during design. Document that a maintainer must first publish the package through an authorized local npm session if it does not yet exist, then configure its trusted publisher. The first successful trusted publish must occur within npm's configuration validation window. Do not create credentials, publish a package, push tags, or change external settings as part of implementation.

Document updating the package version and lockfile together, creating and pushing a matching tag, and the difference between stable and prerelease distribution tags. Recommend protecting release tags and restricting token-based publishing after trusted publishing is verified.

## Failure and recovery

Any failed version check, install, test, build, package inspection, or npm publish prevents GitHub Release creation. npm package versions are immutable. If npm publish succeeds but creating the GitHub Release fails, the maintainer should verify the published version and create the GitHub Release for the existing tag separately rather than republishing the same version. If the initial package version was manually published to bootstrap trusted publishing, use a new version and tag for the first automated publish.

## Verification

Run the existing test suite and build; inspect `npm pack --dry-run` for the runtime JavaScript, type declarations, and README. Validate the workflow syntax and exercise version matching and stable/prerelease classification with both valid and invalid examples. Follow the existing project guidance to verify the packed tarball in a separate CDK consumer where feasible. A real trusted publish and GitHub Release require external npm and GitHub configuration and cannot be verified solely by local checks.

## References

- [Prior release workflow](https://github.com/roberthodgen/ntp-cli/blob/main/.github/workflows/release.yml)
- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
