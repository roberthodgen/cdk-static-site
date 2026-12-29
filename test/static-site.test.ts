import assert from 'node:assert/strict';
import { test } from 'node:test';
import { App, ArnFormat, Aws, Fn, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as iam from 'aws-cdk-lib/aws-iam';
import { StaticSite, type StaticSiteProps } from '../src';

function createStack() {
  return new Stack(new App(), 'TestStack', {
    env: { account: '123456789012', region: 'us-west-2' },
  });
}

const providerArn = 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com';

function createSite(props: Partial<StaticSiteProps> = {}, stack = createStack()) {
  const site = new StaticSite(stack, 'Site', {
    githubOrganization: 'example',
    githubRepository: 'site',
    githubOidcProvider: iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
      stack, 'GitHubProvider', providerArn,
    ),
    ...props,
  });
  return { stack, site, template: Template.fromStack(stack) };
}

test('the site bucket is private, encrypted with S3-managed keys, and requires TLS', () => {
  const { template } = createSite();
  template.hasResourceProperties('AWS::S3::Bucket', {
    BucketEncryption: {
      ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
    },
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
    OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    WebsiteConfiguration: Match.absent(),
  });
  template.hasResourceProperties('AWS::S3::BucketPolicy', {
    PolicyDocument: {
      Statement: Match.arrayWith([Match.objectLike({
        Effect: 'Deny',
        Principal: { AWS: '*' },
        Action: 's3:*',
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      })]),
    },
  });
});

test('CloudFront uses signed read-only access to the private REST origin', () => {
  const { stack, template } = createSite();
  const oacId = template.getResourceId('AWS::CloudFront::OriginAccessControl', {
    Properties: {
      OriginAccessControlConfig: Match.objectLike({
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'always',
        SigningProtocol: 'sigv4',
      }),
    },
  });
  const bucketId = template.getResourceId('AWS::S3::Bucket', {});
  const distributionId = template.getResourceId('AWS::CloudFront::Distribution', {
    Properties: {
      DistributionConfig: Match.objectLike({
        Origins: [Match.objectLike({
          DomainName: { 'Fn::GetAtt': [bucketId, 'RegionalDomainName'] },
          OriginAccessControlId: { 'Fn::GetAtt': [oacId, 'Id'] },
          S3OriginConfig: { OriginAccessIdentity: '' },
        })],
      }),
    },
  });
  const distributionArn = stack.resolve(stack.formatArn({
    service: 'cloudfront',
    account: Aws.ACCOUNT_ID,
    region: '',
    resource: 'distribution',
    resourceName: Fn.ref(distributionId),
    arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
  }));
  template.hasResourceProperties('AWS::S3::BucketPolicy', {
    Bucket: { Ref: bucketId },
    PolicyDocument: {
      Statement: Match.arrayWith([Match.objectLike({
        Effect: 'Allow',
        Principal: { Service: 'cloudfront.amazonaws.com' },
        Action: 's3:GetObject',
        Resource: { 'Fn::Join': ['', [{ 'Fn::GetAtt': [bucketId, 'Arn'] }, '/*']] },
        Condition: { StringEquals: { 'AWS:SourceArn': distributionArn } },
      })]),
    },
  });
});

test('CloudFront redirects HTTP and caches compressed static assets', () => {
  const { stack, site, template } = createSite();
  const distributionId = template.getResourceId('AWS::CloudFront::Distribution', {
    Properties: {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({
          AllowedMethods: ['GET', 'HEAD'],
          CachedMethods: ['GET', 'HEAD'],
          CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6',
          Compress: true,
          ViewerProtocolPolicy: 'redirect-to-https',
        }),
      }),
    },
  });
  assert.deepEqual(stack.resolve(site.domainName), {
    'Fn::GetAtt': [distributionId, 'DomainName'],
  });
});

test('the bucket is retained by default', () => {
  const { template } = createSite();
  template.hasResource('AWS::S3::Bucket', {
    DeletionPolicy: 'Retain',
    UpdateReplacePolicy: 'Retain',
  });
});

test('the caller can opt into deleting the bucket', () => {
  const { template } = createSite({ removalPolicy: RemovalPolicy.DESTROY });
  template.hasResource('AWS::S3::Bucket', {
    DeletionPolicy: 'Delete',
    UpdateReplacePolicy: 'Delete',
  });
});

const certificateArn = 'arn:aws:acm:us-east-1:123456789012:certificate/11111111-2222-3333-4444-555555555555';

test('one certificate and distribution serve the primary domain and cross-domain aliases', () => {
  const stack = createStack();
  const certificate = acm.Certificate.fromCertificateArn(stack, 'Certificate', certificateArn);
  const { site, template } = createSite({
    domainName: 'example.com',
    alternateDomainNames: ['www.example.com', 'example.net', 'www.example.net'],
    certificate,
  }, stack);

  template.resourceCountIs('AWS::CloudFront::Distribution', 1);
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: {
      Aliases: ['example.com', 'www.example.com', 'example.net', 'www.example.net'],
      ViewerCertificate: {
        AcmCertificateArn: certificateArn,
        MinimumProtocolVersion: 'TLSv1.2_2021',
        SslSupportMethod: 'sni-only',
      },
      DefaultCacheBehavior: { ViewerProtocolPolicy: 'redirect-to-https' },
    },
  });
  assert.equal(site.domainName, 'example.com');
});

test('a primary domain works with an empty alternate list', () => {
  const stack = createStack();
  const certificate = acm.Certificate.fromCertificateArn(stack, 'Certificate', certificateArn);
  const { template } = createSite({ domainName: 'example.com', alternateDomainNames: [], certificate }, stack);
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: { Aliases: ['example.com'] },
  });
});

test('custom domain input requires a primary domain and certificate together', () => {
  const stack = createStack();
  const certificate = acm.Certificate.fromCertificateArn(stack, 'Certificate', certificateArn);
  assert.throws(() => createSite({ domainName: 'example.com' }), /domainName and certificate/);
  assert.throws(() => createSite({ certificate }, stack), /domainName and certificate/);
  assert.throws(() => createSite({ alternateDomainNames: ['example.net'] }), /alternateDomainNames/);
});

test('aliases cannot repeat the primary domain with different casing', () => {
  const stack = createStack();
  const certificate = acm.Certificate.fromCertificateArn(stack, 'Certificate', certificateArn);
  assert.throws(() => createSite({
    domainName: 'example.com',
    alternateDomainNames: ['EXAMPLE.COM'],
    certificate,
  }, stack), /Duplicate CloudFront alias/);
});

test('literal domain labels are normalized to lowercase for CloudFront', () => {
  const stack = createStack();
  const certificate = acm.Certificate.fromCertificateArn(stack, 'Certificate', certificateArn);
  const { site, template } = createSite({ domainName: 'EXAMPLE.COM', certificate }, stack);
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: { Aliases: ['example.com'] },
  });
  assert.equal(site.domainName, 'example.com');
});

test('GitHub can assume the role only from the configured repository and branch', () => {
  const cases = [
    { props: {}, subject: 'repo:example/site:ref:refs/heads/main' },
    { props: { githubBranch: 'release/site' }, subject: 'repo:example/site:ref:refs/heads/release/site' },
    {
      props: { githubBranch: 'release/site', githubOwnerId: '123456', githubRepositoryId: '456789' },
      subject: 'repo:example@123456/site@456789:ref:refs/heads/release/site',
    },
  ];
  for (const { props, subject } of cases) {
    const { template } = createSite(props);
    template.resourceCountIs('AWS::IAM::Role', 1);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: Match.exact([{
          Action: 'sts:AssumeRoleWithWebIdentity',
          Effect: 'Allow',
          Principal: { Federated: providerArn },
          Condition: {
            StringEquals: {
              'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
              'token.actions.githubusercontent.com:sub': subject,
            },
          },
        }]),
      },
    });
  }
});

test('immutable GitHub subjects require both numeric IDs', () => {
  assert.throws(() => createSite({ githubOwnerId: '123456' }), /githubOwnerId and githubRepositoryId/);
  assert.throws(() => createSite({ githubRepositoryId: '456789' }), /githubOwnerId and githubRepositoryId/);
  assert.throws(() => createSite({ githubOwnerId: '', githubRepositoryId: '456789' }), /numeric GitHub ID/);
  assert.throws(() => createSite({ githubOwnerId: '123456', githubRepositoryId: 'site' }), /numeric GitHub ID/);
});

test('the deployment role can sync only its bucket and invalidate only its distribution', () => {
  const { template } = createSite();
  const roleId = template.getResourceId('AWS::IAM::Role', {});
  const bucketId = template.getResourceId('AWS::S3::Bucket', {});
  const distributionId = template.getResourceId('AWS::CloudFront::Distribution', {});

  template.resourceCountIs('AWS::IAM::Policy', 1);
  template.hasResourceProperties('AWS::IAM::Role', {
    ManagedPolicyArns: Match.absent(),
    Policies: Match.absent(),
  });
  template.hasResourceProperties('AWS::IAM::Policy', {
    Roles: [{ Ref: roleId }],
    PolicyDocument: {
      Statement: Match.exact([
        {
          Effect: 'Allow',
          Action: 's3:ListBucket',
          Resource: { 'Fn::GetAtt': [bucketId, 'Arn'] },
        },
        {
          Effect: 'Allow',
          Action: ['s3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload'],
          Resource: { 'Fn::Join': ['', [{ 'Fn::GetAtt': [bucketId, 'Arn'] }, '/*']] },
        },
        {
          Effect: 'Allow',
          Action: 'cloudfront:CreateInvalidation',
          Resource: {
            'Fn::Join': ['', [
              'arn:', { Ref: 'AWS::Partition' }, ':cloudfront::123456789012:distribution/', { Ref: distributionId },
            ]],
          },
        },
      ]),
    },
  });
});
