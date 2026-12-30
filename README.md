# @roberthodgen/cdk-static-site

Deploy a static website with a private S3 bucket, a CloudFront distribution, and a GitHub Actions deployment role. `StaticSite` is an AWS CDK v2 construct you add to your own stack.

## Installation

Requires Node.js 22 or newer, `aws-cdk-lib` 2.280.0 or newer within v2, and `constructs` 10.5.0 or newer within v10.

```sh
npm install @roberthodgen/cdk-static-site aws-cdk-lib constructs
```

## Quick start

In the deployment account, use an existing IAM OIDC provider for `https://token.actions.githubusercontent.com` or [register it once](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws#adding-the-identity-provider-to-aws) with audience `sts.amazonaws.com`. Multiple sites can reuse that same provider.

In your CDK app, replace the example account and repository values with yours:

```ts
import { App, CfnOutput, Stack } from 'aws-cdk-lib';
import { OpenIdConnectProvider } from 'aws-cdk-lib/aws-iam';
import { StaticSite } from '@roberthodgen/cdk-static-site';

const app = new App();
const stack = new Stack(app, 'Website', {
  env: { account: '123456789012', region: 'us-west-2' },
});

const githubOidcProvider = OpenIdConnectProvider.fromOpenIdConnectProviderArn(
  stack,
  'GitHubProvider',
  'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com',
);

const site = new StaticSite(stack, 'Site', {
  githubOrganization: 'my-org',
  githubRepository: 'my-website',
  githubOidcProvider,
});

new CfnOutput(stack, 'SiteUrl', { value: `https://${site.domainName}` });
new CfnOutput(stack, 'SiteBucket', { value: site.bucket.bucketName });
new CfnOutput(stack, 'DistributionId', { value: site.distribution.distributionId });
new CfnOutput(stack, 'DeployRoleArn', { value: site.role.roleArn });
new CfnOutput(stack, 'SiteRegion', { value: stack.region });
```

Deploy your stack using your usual CDK workflow, then upload the site using the workflow below. The generated CloudFront hostname works without a custom certificate or DNS record. The bucket is private, uses S3-managed encryption, and allows CloudFront to read objects through Origin Access Control. CloudFront redirects HTTP requests to HTTPS on the same hostname and serves `index.html` at `/`. Other paths map to object keys as requested, so route fallback and per-directory index rewrites are the responsibility of the consumer.

### GitHub immutable OIDC subjects

If your repository uses [immutable OIDC subjects](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims), set `githubOwnerId` and `githubRepositoryId` as strings in the construct props. GitHub uses this format by default for repositories created after July 15, 2026, and when a repository is renamed or transferred after that date. Older repositories that opt in also use this format. To look up the IDs:

```sh
gh api repos/my-org/my-website \
  --jq '{githubOwnerId: (.owner.id | tostring), githubRepositoryId: (.id | tostring)}'
```

Omit both ID props for repositories using the legacy subject format. The trust policy matches one exact repository and branch subject in the selected format.

## Primary and alternate domains

To serve the same site from several hostnames, supply a primary `domainName`, an ACM certificate, and any `alternateDomainNames`. Replace the `new StaticSite(...)` call above with this example and add the ACM import:

```ts
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';

const certificate = Certificate.fromCertificateArn(
  stack,
  'SiteCertificate',
  'arn:aws:acm:us-east-1:123456789012:certificate/11111111-2222-3333-4444-555555555555',
);

const site = new StaticSite(stack, 'Site', {
  githubOrganization: 'my-org',
  githubRepository: 'my-website',
  githubOidcProvider,
  domainName: 'example.com',
  alternateDomainNames: ['www.example.com', 'example.net', 'www.example.net'],
  certificate,
});
```

The certificate must be **issued in `us-east-1`**, in the distribution’s AWS account, and cover every configured hostname. A wildcard such as `*.example.com` does not cover `example.com` or any `example.net` hostname.

Point each name at `site.distribution.distributionDomainName`. Use Route 53 alias records (A and optionally AAAA for IPv6), or equivalent records from your DNS provider. For a zone apex such as `example.com`, use an alias or CNAME flattening rather than a standard CNAME. Each alias serves the site directly. For example, `http://www.example.net` redirects to `https://www.example.net`.

### Props

| Prop | Description |
| --- | --- |
| `githubOrganization` | Required. GitHub organization or account name as it appears in the OIDC subject. |
| `githubRepository` | Required. Repository name without the owner prefix. |
| `githubOidcProvider` | Required. The deployment account’s IAM OIDC provider for GitHub Actions. |
| `githubBranch` | Trusted branch name without `refs/heads/`; defaults to `main`. |
| `githubOwnerId` | Numeric GitHub owner ID as a string. Required with `githubRepositoryId` for immutable OIDC subjects. |
| `githubRepositoryId` | Numeric GitHub repository ID as a string. Required with `githubOwnerId` for immutable OIDC subjects. |
| `domainName` | Primary custom hostname. Supply it together with `certificate`. |
| `alternateDomainNames` | Additional hostnames on the same distribution. Requires `domainName` and `certificate`. |
| `certificate` | ACM certificate covering the primary and all alternate hostnames. |
| `removalPolicy` | Bucket removal policy. Defaults to `RemovalPolicy.RETAIN`. An opt-in `DESTROY` requires an empty bucket before CloudFormation can delete it. |

The construct exposes `bucket`, `distribution`, `role`, and `domainName`. The `domainName` property is the primary custom hostname when configured and the generated CloudFront hostname otherwise.

## Deploy with GitHub Actions

Set the following **repository variables** from the CDK outputs:

| Repository variable | Stack output |
| --- | --- |
| `AWS_REGION` | `SiteRegion` |
| `AWS_DEPLOY_ROLE_ARN` | `DeployRoleArn` |
| `SITE_BUCKET` | `SiteBucket` |
| `DISTRIBUTION_ID` | `DistributionId` |

In your **website repository**, add `.github/workflows/deploy.yml`. The example assumes `npm run build` produces `dist/index.html`; change the build steps and directory to match your site.

```yaml
name: Deploy static site
on:
  push:
    branches: [main]

permissions:
  contents: read
  id-token: write

concurrency:
  group: static-site-deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      SITE_BUCKET: ${{ vars.SITE_BUCKET }}
      DISTRIBUTION_ID: ${{ vars.DISTRIBUTION_ID }}
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build
      - run: test -f dist/index.html
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - run: aws s3 sync dist/ "s3://$SITE_BUCKET" --delete
      - run: aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths '/*'
```

The role permits uploads and deletions in this site bucket and invalidation of this distribution. `--delete` removes bucket objects absent from the build output. If you change `githubBranch`, update the workflow trigger to match. GitHub jobs using `environment:` or triggered by pull requests generally receive a different OIDC subject and cannot assume this role.

## Copyable prompt: set up CI/CD in another repository

Paste this prompt into your coding assistant from the root of the repository you want to deploy.

```text
Set up CI/CD for this static site using @roberthodgen/cdk-static-site. Work in
this repository and leave me a checklist for any AWS or GitHub setup that I
need to do manually.

1. Find the construct and inspect this repository.
   - Read the library README and public API at
     https://github.com/roberthodgen/cdk-static-site. Check the npm package at
     https://www.npmjs.com/package/@roberthodgen/cdk-static-site.
   - Find the site build command, output directory, lockfile, GitHub owner,
     repository, deployment branch, and any existing CDK app or workflows.
     Use existing settings where possible. Ask for missing account, region,
     branch, or domain details rather than inventing values.
   - If the package is not published, report that as a dependency for CI.
     For local verification, you can build and pack the source with npm and
     install the tarball. Do not leave CI pointing to a local-only path.

2. Add the infrastructure.
   - Use npm and TypeScript for the CDK app. Use Node.js 22+, aws-cdk-lib
     2.280.0 or later within v2, and constructs 10.5.0 or later within v10.
     Install the construct and compatible peers in the CDK app and update its
     npm lockfile. Reuse an existing CDK stack if it fits; otherwise add one
     explicitly targeting the chosen AWS account and region.
   - Add StaticSite with the actual GitHub owner, repository, and branch.
     Import the deployment account's existing GitHub OIDC provider by ARN.
     If the repository uses immutable OIDC subjects, supply both
     githubOwnerId and githubRepositoryId as strings.
   - If custom domains are requested, configure domainName and any
     alternateDomainNames with one ACM certificate in us-east-1 covering
     every hostname. Otherwise use the generated CloudFront hostname.
   - Output the bucket name, CloudFront distribution ID and hostname, deploy
     role ARN, and stack region so I can configure GitHub and DNS.

3. Add or update .github/workflows/deploy.yml.
   - Deploy on pushes to the branch trusted by StaticSite. Give the deploy
     job contents: read and id-token: write. Use
     aws-actions/configure-aws-credentials with the CDK deploy role ARN and
     AWS region from GitHub repository variables. Do not use AWS access keys
     or add a GitHub environment to the branch-trusted job.
   - Use the site's actual install and build commands, working directory,
     and artifact path. Use npm ci for npm projects with a lockfile. Verify
     that the generated directory contains index.html before syncing it to
     S3. Use --delete only if the bucket should mirror the build output.
     Invalidate /* on the site's CloudFront distribution after the sync.
   - Use AWS_REGION, AWS_DEPLOY_ROLE_ARN, SITE_BUCKET, and DISTRIBUTION_ID
     as repository variables. Keep CDK infrastructure deployment separate
     from the content workflow; its role can only deploy site files.

4. Verify locally and tell me what to do next.
   - Run the site's build and synthesize the CDK app using its normal entry
     point. Report the files changed and any checks you could not run.
     Do not deploy or modify my AWS or GitHub settings without approval.
   - Tell me to register or confirm the IAM OIDC provider in the deployment
     account: https://token.actions.githubusercontent.com with audience
     sts.amazonaws.com. Confirm whether the repository uses immutable
     subjects and where to find its IDs if needed.
   - If using custom domains, have me obtain and validate the ACM certificate
     in us-east-1 before deploying the stack. Tell me how to bootstrap the
     chosen CDK account/region if needed and deploy with my AWS credentials.
   - After deployment, map each GitHub repository variable to its exact CDK
     output. For custom domains, have me point each DNS name at the
     CloudFront hostname. Then tell me how to trigger the workflow and
     verify that the site serves over HTTPS.
```

## Development and release

```sh
npm ci
npm run build
npm test
npm pack --dry-run
```

`npm run watch` rebuilds library files as you edit. See [AGENT.md](AGENT.md) for the release process.

### Publishing a release

The npm trusted publisher must identify GitHub owner `roberthodgen`, repository
`cdk-static-site`, workflow `publish.yml`, and environment `npm`, with direct
`npm publish` allowed. The connection is already configured; check these
settings if authentication fails. npm requires a newly created trusted
publisher configuration to complete its first successful publish within two
days, or it must be recreated. See
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

If the package does not yet exist on npm, an authorized maintainer may need to
publish it once manually from a verified checkout with `npm publish --access
public`, then configure or confirm the trusted publisher. Published versions
cannot be reused; bump to a new version for the first automated release.

For subsequent releases, start from a clean, up-to-date `main` after the
release workflow and changes to release have been merged. Choose `major`,
`minor`, or `patch`; for example:

```sh
npm version patch -m "chore(release): %s"
git push --follow-tags origin main
```

`npm version` updates `package.json` and `package-lock.json`, creates a
release commit, and creates a matching annotated `v` tag. The push sends the
commit and reachable annotated tags, so check for other local tags first.
If branch protection requires version changes to go through a pull request,
use `npm version patch --no-git-tag-version` instead, review and merge the
version change, then create and push an annotated matching tag on the merged
commit.

The workflow validates the tag, tests and builds the package, publishes to npm,
then creates a GitHub Release with generated notes. Stable versions use npm's
`latest` dist-tag; prereleases such as `v0.2.0-beta.1` use `next` and are marked
as GitHub prereleases. Protect release tags to limit who can initiate a
publication. After verifying trusted publishing works, consider disabling
token-based publishing in the package settings.

If npm publishing succeeds but GitHub Release creation fails, verify the
published version on npm and create the GitHub Release separately for the
existing tag (mark it as a prerelease when applicable). Do not retry publishing
the same version: npm does not allow a published version to be reused.
