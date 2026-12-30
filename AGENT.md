# Project guide

## Purpose

`@roberthodgen/cdk-static-site` is a TypeScript AWS CDK v2 construct library. It provides a private S3 and CloudFront site and a GitHub Actions OIDC role for deploying its content.

## Local development

- Use Node.js 22+ and npm. Run `npm ci` after cloning, or `npm install` when changing dependencies. Commit the lockfile alongside dependency changes.
- Run `npm test` to compile and run Node’s test runner with CDK synthesis assertions. Tests do not need AWS credentials.
- Run `npm run build` for the JS and declaration files in `dist/`, or `npm run watch` to rebuild during development.
- `src/index.ts` defines the npm package’s public exports. Test the synthesized resources rather than CDK implementation details.

## Consumer use

Instantiate `StaticSite` in an existing CDK stack and supply the deployment account’s GitHub OIDC provider, owner, and repository. Use `site.bucket.bucketName`, `site.distribution.distributionId`, and `site.role.roleArn` in the deployment workflow. See [README.md](README.md) for example CDK code, DNS setup, and GitHub Actions configuration.

## Design constraints

- Keep the project plain npm and TypeScript. CDK and Constructs are peer dependencies; test with the declared minimums before changing the peer ranges.
- Keep the bucket private with S3-managed encryption, HTTPS enforcement, and signed CloudFront origin access. Preserve content by default with `RemovalPolicy.RETAIN`.
- CloudFront redirects HTTP to HTTPS on the same hostname. Primary and alternate names share one distribution and an ACM certificate in `us-east-1`. Callers manage the certificate and DNS records.
- GitHub trust uses an exact repository and branch subject and the AWS STS audience. Support both GitHub subject formats through paired owner and repository ID props. Keep S3 grants limited to the site bucket and CloudFront invalidations limited to the site distribution.

## Release and versioning

Use semantic versioning. Decide whether a change is breaking by considering all public types, defaults, and deployed resources; take special care with construct IDs, since changing them can replace live resources. Update the package version and lockfile together, for example with `npm version <patch|minor|major> --no-git-tag-version`.

Before publishing, run `npm ci`, `npm run build`, `npm test`, and `npm pack --dry-run`. Check that the package includes the runtime JS, type declarations, and README, and install the tarball in a separate CDK app to verify a consumer can synthesize it. Push a `v` tag matching the package version to run `.github/workflows/publish.yml` in the `npm` environment. It publishes via npm trusted publishing and creates a GitHub Release; prereleases use the `next` npm dist-tag. See the README for bootstrap, configuration, and recovery instructions. Do not publish or push tags without maintainer authorization.
