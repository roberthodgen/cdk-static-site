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

## Development and release

```sh
npm ci
npm run build
npm test
npm pack --dry-run
```

`npm run watch` rebuilds library files as you edit. See [AGENT.md](AGENT.md) for the release process.
