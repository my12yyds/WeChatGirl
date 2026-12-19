const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function verifyHook42012(directory) {
  const build = JSON.parse(fs.readFileSync(path.join(directory, 'build.json'), 'utf8').replace(/^\uFEFF/, ''));
  if (build.targetVersion !== '4.2.0.12' || build.integration !== 'WeChatAgent-1' || build.profile !== '4.2.0.12-stickers-v2' ||
      !['nativeTextSend', 'nativeImageSend', 'nativeMentionSend', 'nativeStickerSend'].every(key => build[key] === true)) throw Error('4.2 Hook build profile mismatch.');
  if (build.productionEnabled !== true || build.runtimeVerified !== true ||
      !['coldStart', 'textReceipt', 'imageReceipt', 'stickerReceipt', 'animatedSticker'].every(key => build.acceptance?.[key] === true)) throw Error('4.2 Hook runtime acceptance is required.');
  if (build.nativeVoiceSend === true && (build.nativeVoiceProtocol !== 'silk-receipt-v1' || build.acceptance?.voiceReceipt !== true)) throw Error('4.2 Hook voice acceptance is required.');
  for (const [file, expected] of [['wechatagent-text-4.2.0.12.dll', build.sha256], ['wechatagent-text-loader.exe', build.loaderSha256]]) {
    if (!/^[a-f0-9]{64}$/.test(expected || '') || crypto.createHash('sha256').update(fs.readFileSync(path.join(directory, file))).digest('hex') !== expected) throw Error('4.2 Hook resource hash mismatch: ' + file);
  }
  return build;
}
module.exports = { verifyHook42012 };
