import { verifyHook42012 } from '../desktop/hook-resources.cjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function verifyHookBuild(directory, version = '4.2.0.12') {
  if (version !== '4.2.0.12') throw Error('Use the existing exact-version checks for legacy Hook builds.');
  return verifyHook42012(directory);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { verifyHookBuild(process.argv[2], process.argv[3]); console.log('Verified exact-version Hook resources and acceptance.'); }
  catch { console.error('HOOK_RESOURCE_INVALID: Hook build, hashes or runtime acceptance do not match.'); process.exitCode = 1; }
}
