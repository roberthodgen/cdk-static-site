# CDK Static Site Design

## Goal

Publish `@roberthodgen/cdk-static-site` as a plain npm and TypeScript construct library for AWS CDK v2. Consumers instantiate `StaticSite` in their own stack. The library uses no project generator or multi-language publishing tool.

## Public API

Export `StaticSite` and `StaticSiteProps` from the package root. Require `githubOrganization`, `githubRepository`, and a caller-provided `githubOidcProvider` (`iam.IOpenIdConnectProvider`). Default `githubBranch` to `main`. Accept a primary `domainName` and `certificate` (`acm.ICertificate`) as an optional pair. When both are supplied, accept optional `alternateDomainNames` (`readonly string[]`). Alternate names may be subdomains or belong to different domains. Accept an optional `removalPolicy` that defaults to `RemovalPolicy.RETAIN`.

Expose `bucket`, `distribution`, `role`, and `domainName`. The effective `domainName` is the configured custom hostname or the generated CloudFront hostname. Document the properties with JSDoc.

## Infrastructure and permissions

- Use an S3 REST origin backed by a bucket with S3-managed encryption, public access blocked, bucket-owner-enforced object ownership, and HTTPS enforced. Use CloudFront Origin Access Control with signed origin requests and a bucket policy restricted to the distribution.
- Serve site content only over HTTPS. Redirect HTTP requests to HTTPS on the same hostname for the primary domain, every alternate domain, and the generated CloudFront hostname. Serve `index.html` at the root and enable caching and compression for static assets. Keep missing-object responses intact for ordinary static hosting.
- Configure the primary name and all alternate names as CloudFront aliases on the same distribution. Each alias serves the same content on its own hostname. For example, `example.com` can be the primary name with `www.example.com`, `example.net`, and `www.example.net` as alternate names. The single supplied ACM certificate must be issued in `us-east-1` and cover every configured hostname. Callers own DNS records for all names and certificate validation. Reject a partial domain/certificate configuration, alternate names without the primary name and certificate, and duplicate literal aliases (case-insensitive) at construction.
- Require the account’s GitHub OIDC provider from callers so several constructs can share it. The trust policy permits only `sts:AssumeRoleWithWebIdentity` with audience `sts.amazonaws.com` and an exact `repo:<organization>/<repository>:ref:refs/heads/<branch>` subject. For repositories using immutable subjects, callers supply both `githubOwnerId` and `githubRepositoryId` to match `repo:<organization>@<owner-id>/<repository>@<repo-id>:ref:refs/heads/<branch>` instead. Document that GitHub environment and pull-request subjects are incompatible with this branch trust. The deployment policy scopes S3 sync operations to the site bucket and its objects, and `cloudfront:CreateInvalidation` to the site distribution.
- Retain site data by default. Document how to empty the bucket before stack deletion if the caller chooses `DESTROY`.

## Packaging and verification

Compile with strict `tsc` and ship compiled JavaScript and declarations. Track the npm lockfile; declare CDK and Constructs as peers and use development dependencies to build and test. Provide `build`, `watch`, and `test` scripts; use Node’s built-in test runner and CDK assertions. Verify the private origin, signed access, HTTPS redirection, primary and alternate aliases across different domains, input validation, exact OIDC trust, scoped deployment permissions, and retention behavior through synthesis.

The README documents installation, a quick start, props, DNS and certificate requirements, and a GitHub Actions deployment workflow. `AGENT.md` documents local development, consumer usage, design constraints, and semantic versioning. Before release, verify the npm tarball and that a separate TypeScript CDK app can import and synthesize the packaged construct.
