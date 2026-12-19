// Source reference: sourcepro5/WeChatAgent@38c1060ce500a294d69a4a2f9e07ca1b63a08b06 (MIT).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

test('voice reader validates synthetic message, media and account boundaries',()=>{
  const root=path.resolve(import.meta.dirname,'..');
  const python=process.env.WECHATAGENT_TEST_PYTHON??'python';
  const result=spawnSync(python,['-B',path.join(root,'scripts/test-voice-input.py')],{cwd:root,encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(result.status,0,result.stderr||result.stdout||result.error?.message);
});
