import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {windowsPowerShellExecutable,windowsPowerShellEnvironment} from './console-process.mjs';
test('startup waits for the selected version core and distinguishes launcher/renderer processes',{skip:process.platform!=='win32'},()=>{
  const result=spawnSync(windowsPowerShellExecutable(),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./test-hook-startup.ps1',import.meta.url)),'-HelperFile',fileURLToPath(new URL('./hook-client-health.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:15000,env:windowsPowerShellEnvironment()});
  assert.equal(result.status,0,result.stderr||result.stdout||result.error?.message);
  assert.match(result.stdout,/STARTUP_FIXTURES_PASSED/);
});
