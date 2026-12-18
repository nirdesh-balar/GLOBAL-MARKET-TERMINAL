// Keep stable bundle/profile identity and the existing native verification hook.
// Never inherit a publisher or a signing identity from a release environment.
const {isAbsolute} = require('node:path');
const base = require('./public-mac.config.cjs');
const {GMT_PRIVATE_STAGE: stage, GMT_MAC_OUTPUT: output, GMT_SIGNED_RELEASE: signed} = process.env;
if (signed !== '0' || !stage || !output || !isAbsolute(stage) || !isAbsolute(output) ||
    base.extraMetadata.updateReadiness !== 'blocked-unsigned') {
  throw Error('Use the private Mac command from a clean official-origin checkout');
}
module.exports = {
  ...base,
  publish: null,
  extraMetadata: {...base.extraMetadata, privateCandidate: true},
  extraResources: [{from: stage + '/dist/imt-backend', to: 'backend'}],
  // Include only notices belonging to this revision, never local audit exports.
  files: [...base.files.filter(pattern => pattern !== 'THIRD_PARTY_NOTICES/**/*'),
    ...require('node:child_process').execFileSync('git', ['ls-files', '-z', 'THIRD_PARTY_NOTICES'],
      {encoding:'utf8'}).split('\0').filter(Boolean)],
  afterSign: async context => {
    if (!base.extraMetadata.sourceRevision) throw Error('Missing clean source revision');
    await require('./public-after-sign.cjs')(context);
    const {verifyPrivateApp} = await import('../scripts/package-private-mac.mjs');
    await verifyPrivateApp(context.appOutDir, stage, base.extraMetadata.sourceRevision);
  }
};
