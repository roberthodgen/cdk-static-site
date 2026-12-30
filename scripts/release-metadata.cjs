const { appendFileSync } = require('node:fs');
const { version } = require('../package.json');

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function releaseMetadata(tag, packageVersion) {
  const match = semver.exec(packageVersion);
  if (!match) throw new Error(`Invalid package version: ${packageVersion}`);
  if (tag !== `v${packageVersion}`) {
    throw new Error(`Release tag ${tag} does not match package version ${packageVersion}`);
  }
  const prerelease = match[4] !== undefined;
  return { npmTag: prerelease ? 'next' : 'latest', prerelease };
}

if (require.main === module) {
  try {
    const { npmTag, prerelease } = releaseMetadata(process.env.GITHUB_REF_NAME, version);
    if (!process.env.GITHUB_OUTPUT) throw new Error('GITHUB_OUTPUT is required');
    appendFileSync(process.env.GITHUB_OUTPUT, `npm_tag=${npmTag}\nprerelease=${prerelease}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { releaseMetadata };
