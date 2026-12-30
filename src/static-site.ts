import { ArnFormat, RemovalPolicy, Stack, Token } from 'aws-cdk-lib';
import type { ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

/** Configuration for a private static site and its GitHub Actions deployment role. */
export interface StaticSiteProps {
  /** GitHub organization or personal account that owns the deployment repository. */
  readonly githubOrganization: string;

  /** Repository name without the owner prefix. */
  readonly githubRepository: string;

  /** The account's IAM OIDC provider for https://token.actions.githubusercontent.com. */
  readonly githubOidcProvider: iam.IOpenIdConnectProvider;

  /** Branch name without the `refs/heads/` prefix. Defaults to `main`. */
  readonly githubBranch?: string;

  /** Numeric GitHub owner ID for immutable OIDC subjects. Requires {@link githubRepositoryId}. */
  readonly githubOwnerId?: string;

  /** Numeric GitHub repository ID for immutable OIDC subjects. Requires {@link githubOwnerId}. */
  readonly githubRepositoryId?: string;

  /** Primary custom hostname. Requires {@link certificate}. */
  readonly domainName?: string;

  /** Additional hostnames that serve the same site. Requires a primary name and certificate. */
  readonly alternateDomainNames?: readonly string[];

  /** ACM certificate in us-east-1 that covers the primary hostname and every alternate. */
  readonly certificate?: ICertificate;

  /** Removal policy for the site bucket. Defaults to `RemovalPolicy.RETAIN`. */
  readonly removalPolicy?: RemovalPolicy;
}

/** Hosts static files through CloudFront and grants one GitHub branch deployment access. */
export class StaticSite extends Construct {
  /** Private bucket to which the deployment workflow syncs files. */
  readonly bucket: s3.Bucket;

  /** CloudFront distribution serving the site. */
  readonly distribution: cloudfront.Distribution;

  /** Deployment role assumed by GitHub Actions. */
  readonly role: iam.Role;

  /** Primary custom hostname if configured; otherwise the generated CloudFront hostname. */
  readonly domainName: string;

  constructor(scope: Construct, id: string, props: StaticSiteProps) {
    super(scope, id);
    const domainNames = configuredDomainNames(props);
    const gitHubSubject = githubBranchSubject(props);

    this.bucket = new s3.Bucket(this, 'Bucket', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      enforceSSL: true,
      removalPolicy: props.removalPolicy ?? RemovalPolicy.RETAIN,
    });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      domainNames,
      certificate: props.certificate,
      minimumProtocolVersion: props.certificate ? cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021 : undefined,
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
      },
    });
    this.domainName = domainNames?.[0] ?? this.distribution.distributionDomainName;

    this.role = new iam.Role(this, 'DeployRole', {
      assumedBy: new iam.WebIdentityPrincipal(props.githubOidcProvider.openIdConnectProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': gitHubSubject,
        },
      }),
    });

    this.role.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ['s3:ListBucket'],
      resources: [this.bucket.bucketArn],
    }));
    this.role.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ['s3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload'],
      resources: [this.bucket.arnForObjects('*')],
    }));
    this.role.addToPrincipalPolicy(new iam.PolicyStatement({
      actions: ['cloudfront:CreateInvalidation'],
      resources: [Stack.of(this).formatArn({
        service: 'cloudfront',
        region: '',
        resource: 'distribution',
        resourceName: this.distribution.distributionId,
        arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
      })],
    }));
  }
}

function githubBranchSubject(props: StaticSiteProps): string {
  const { githubOrganization, githubRepository, githubOwnerId, githubRepositoryId, githubBranch = 'main' } = props;
  const branchSuffix = `:ref:refs/heads/${githubBranch}`;
  if (githubOwnerId === undefined && githubRepositoryId === undefined) {
    return `repo:${githubOrganization}/${githubRepository}${branchSuffix}`;
  }
  if (githubOwnerId === undefined || githubRepositoryId === undefined) {
    throw new Error('Provide githubOwnerId and githubRepositoryId together.');
  }
  for (const id of [githubOwnerId, githubRepositoryId]) {
    if (!Token.isUnresolved(id) && !/^[1-9]\d*$/.test(id)) {
      throw new Error('githubOwnerId and githubRepositoryId must each be a numeric GitHub ID.');
    }
  }
  return `repo:${githubOrganization}@${githubOwnerId}/${githubRepository}@${githubRepositoryId}${branchSuffix}`;
}

function configuredDomainNames(props: StaticSiteProps): string[] | undefined {
  const { domainName, certificate, alternateDomainNames = [] } = props;
  if (alternateDomainNames.length > 0 && (!domainName || !certificate)) {
    throw new Error('alternateDomainNames requires both domainName and certificate.');
  }
  if ((domainName !== undefined) !== (certificate !== undefined) || domainName === '') {
    throw new Error('Provide domainName and certificate together.');
  }
  if (domainName === undefined) {
    return undefined;
  }

  const aliases = new Set<string>();
  for (const name of [domainName, ...alternateDomainNames]) {
    const alias = Token.isUnresolved(name) ? name : name.toLowerCase();
    if (aliases.has(alias)) {
      throw new Error(`Duplicate CloudFront alias: ${name}`);
    }
    aliases.add(alias);
  }
  return [...aliases];
}
