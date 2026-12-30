# CDK Static Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox syntax for tracking.

**Goal:** Ship an npm construct that provisions a private static site, optional CloudFront aliases, and a branch-scoped GitHub Actions deploy role.

**Architecture:** `StaticSite` owns its bucket, distribution, and role. Consumers supply the account’s GitHub OIDC provider and, for custom hosting, a certificate covering every configured hostname.

**Tech Stack:** npm, Node.js 22+, TypeScript 5.9, AWS CDK 2.280+, Constructs 10.5+, Node’s test runner, CDK assertions.

**Spec:** [CDK Static Site Design](../specs/2026-12-29-cdk-static-site-design.md)

## Global Constraints

- Package name: `@roberthodgen/cdk-static-site`.
- Export a construct and typed props. Use plain npm and TypeScript; no Projen or jsii setup.
- Use `RemovalPolicy.RETAIN` and the GitHub branch `main` by default.
- Redirect HTTP to HTTPS on the same hostname, including independently registered aliases.
- Run assertions against synthesized CDK stacks without requiring AWS credentials.
- Preserve existing workspace files. Do not commit, create a worktree, push, publish, or deploy without authorization.

## File Structure

- `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`: npm metadata, reproducible setup, compilation, and ignored artifacts.
- `src/index.ts`: package-root exports.
- `src/static-site.ts`: construct, props, validation, and infrastructure.
- `test/static-site.test.ts`, `tsconfig.test.json`: CDK assertion suite and test compilation.
- `README.md`, `AGENT.md`: consumer, deployment, maintenance, and release guidance.

## Review Focus

- A hostname alone, certificate alone, or alternate list alone fails before resources are created: Task 2.
- A literal alternate that repeats the primary name with different casing is rejected: Task 2.
- A certificate with several aliases all attaches to one distribution with HTTPS redirects: Task 2.
- A branch containing `/` retains its complete name in an exact-match OIDC subject: Task 3.
- The packed module can be installed, type-checked, and synthesized in an independent consumer: Task 4.

### Task 1: Toolchain and secure hosting

**Files:** `package.json`, `package-lock.json`, `.gitignore`, `tsconfig.json`, `tsconfig.test.json`, `src/index.ts`, `src/static-site.ts`, `test/static-site.test.ts`.

**Interface:** Exports `class StaticSite extends Construct` with `constructor(scope: Construct, id: string, props: StaticSiteProps)`. Hosting fields are `readonly bucket: s3.Bucket`, `readonly distribution: cloudfront.Distribution`, and `readonly domainName: string`. Props include `readonly removalPolicy?: RemovalPolicy` and the fields defined in Tasks 2 and 3.

- [ ] Configure npm package metadata (`0.1.0`, `dist/index.js`, `dist/index.d.ts`, `files: ["dist"]`), peer ranges `^2.280.0` and `^10.5.0`, matching development dependencies at those minimum versions, TypeScript 5.9, and Node types matching the Node 22 floor. Add `build`, `watch`, `test`, and `prepack` scripts. Compile library sources to `dist/` and tests and their imports to `.test-dist/`, using strict TypeScript and its Node16 module mode for CommonJS output. Add repository ignores and generate the lockfile with npm.
- [ ] Compile a minimal construct shell with the public constructor and a test that expects the bucket to use `AES256`, block all four public access settings, enforce bucket ownership, and have a secure transport deny policy. Run the test and confirm it fails because the bucket is missing.
- [ ] Add the private bucket and its URL security policy, and confirm the test passes.
- [ ] Write and run failing assertions for OAC `SigningBehavior: always`, `SigningProtocol: sigv4`, an S3 origin referencing the bucket’s regional domain, and a bucket allow policy restricted by the distribution’s `AWS:SourceArn`. Assert that the distribution serves `index.html`, permits `GET` and `HEAD`, compresses responses, uses the managed optimized cache policy, and has `ViewerProtocolPolicy: redirect-to-https`. Assert that the default `domainName` resolves to the distribution hostname.
- [ ] Implement hosting with `S3BucketOrigin.withOriginAccessControl` and `cloudfront.Distribution`, then run `npm test`.
- [ ] Write failing assertions for `DeletionPolicy` and `UpdateReplacePolicy` when defaulting to `Retain` and overriding with `RemovalPolicy.DESTROY`. Apply the prop to the bucket and run `npm test`.

### Task 2: Primary domain and alternate names

**Files:** `src/static-site.ts`, `test/static-site.test.ts`.

**Interface:** Add `readonly domainName?: string`, `readonly certificate?: acm.ICertificate`, and `readonly alternateDomainNames?: readonly string[]` to `StaticSiteProps`.

- [ ] Write failing assertions that a single distribution synthesizes `Aliases: ["example.com", "www.example.com", "example.net", "www.example.net"]`, `ViewerProtocolPolicy: redirect-to-https`, and the supplied certificate with SNI and a minimum TLS policy of `TLSv1.2_2021`. Assert that `site.domainName` is `"example.com"`.
- [ ] Write failing `assert.throws` cases for hostname alone, certificate alone, alternate names alone, and `example.com` paired with `EXAMPLE.COM`. Check that a primary name and certificate also work with an empty alternate list.
- [ ] Validate the domain configuration before constructing resources. Pass the primary name followed by the alternate names to CloudFront and pass the supplied certificate unchanged. Check literal aliases case-insensitively; compare CDK token strings without lowercasing them so they can resolve intact. Return the configured primary name through `domainName` when present. Run `npm test`.

### Task 3: GitHub deployment role

**Files:** `src/static-site.ts`, `test/static-site.test.ts`.

**Interface:** Require `readonly githubOrganization: string`, `readonly githubRepository: string`, and `readonly githubOidcProvider: iam.IOpenIdConnectProvider` in `StaticSiteProps`; accept `readonly githubBranch?: string`. Expose `readonly role: iam.Role`.

- [ ] Write and run failing assertions for the provider ARN, `sts:AssumeRoleWithWebIdentity`, and `StringEquals` conditions for `token.actions.githubusercontent.com:aud = sts.amazonaws.com` and `token.actions.githubusercontent.com:sub = repo:example/site:ref:refs/heads/main`. Repeat with `release/site` to pin the complete branch name.
- [ ] Implement the trust policy with `iam.WebIdentityPrincipal` and the supplied provider, then run `npm test`.
- [ ] Write and run failing assertions on the deployment role’s complete set of identity-policy grants: `s3:ListBucket` on the bucket ARN; `s3:PutObject`, `s3:DeleteObject`, and `s3:AbortMultipartUpload` on its object ARN; and `cloudfront:CreateInvalidation` on the ARN of this distribution. Assert exact resource scopes and that no additional grants are present.
- [ ] Use explicit IAM statements for those operations. Build the regionless distribution ARN with `Stack.formatArn`, using the stack’s partition and account. Run `npm test`.

### Task 4: Documentation and package verification

**Files:** `README.md`, `AGENT.md`, and all public API declarations.

- [ ] Document install and usage with an imported account-level provider, standard and custom-domain examples, full props and outputs, certificate coverage, DNS for every alias, branch-only GitHub subjects, and bucket retention and teardown.
- [ ] Include a workflow with `id-token: write`, a `main` push trigger, AWS credential configuration for the deploy role, an example build step producing `dist/`, `aws s3 sync dist/ "s3://$SITE_BUCKET" --delete`, and `aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths '/*'`. List the required repository variables and show how CDK outputs supply their values.
- [ ] Write `AGENT.md` covering clean installation, development scripts, package contents, consumer usage, design limitations, and semantic versioning. Add JSDoc to the exported class, interface, props, and attributes.
- [ ] Run `npm ci`, `npm run build`, `npm test`, and `npm pack --dry-run`; confirm the tarball contains the runtime JS and declarations but excludes test and workspace files.
- [ ] Pack into a temporary directory. Install the tarball and its minimum CDK/Constructs peer versions into a separate consumer project. Type-check a TypeScript app importing both exports, then execute it to synthesize a stack and confirm it contains the expected S3 bucket, CloudFront distribution, and IAM role. Inspect `git status --short` and `git diff --check`.
