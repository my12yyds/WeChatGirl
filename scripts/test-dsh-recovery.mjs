import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {needsDshSetup,needsWeChatRepair} from '../public/console/process-recovery.js';
import {taskFailureMessage} from './console-process.mjs';
import {DshConnectionGuard} from '../components/qq-bridge/src/core/dsh-connection.js';
import {MessageBuffer} from '../components/qq-bridge/src/core/message-buffer.js';
import {SocialEngine} from '../components/qq-bridge/src/core/social-engine.js';

test('DSH failures direct users to DSH settings, while hook and port failures retain their recovery', () => {
  for (const output of ['DSH_PLUGIN_NOT_READY: Enable the local plugin', 'DSH_NOT_CONFIGURED', '[DSH_IMPORT_RUNNING] 请退出 DSH', '[DSH_IMPORT_UNSUPPORTED] 请升级 DSH', 'ACCOUNT_SWITCH_REQUIRES_DSH_RESTART']) {
    assert.equal(needsDshSetup(output), true);
    assert.equal(needsWeChatRepair(output), false);
  }
  assert.equal(needsDshSetup('SERVICE_PORT_IN_USE service=adapter port=8766'), false);
  assert.equal(needsDshSetup('HOOK_NOT_LISTENING'), false);
  assert.equal(needsWeChatRepair('HOOK_NOT_LISTENING'), true);
  assert.match(taskFailureMessage('DSH_PLUGIN_NOT_READY', 1), /相同组件 ID/);
});

function connectionFixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-connection-test-'));
 const buffer=new MessageBuffer(path.join(root,'messages.json'));
 const checks=[];
 const original={ready:true,instanceId:'original'};
 const guard=new DshConnectionGuard({buffer,retryDelayMs:0,probe:async()=>{
  const result=checks.length?checks.shift():original;
  if(result instanceof Error)throw result;
  return result;
 }});
 t.after(()=>{guard.stop();fs.rmSync(root,{recursive:true,force:true});});
 return {buffer,checks,original,guard};
}

test('a transient health failure during generation preserves the batch and sends one reply', {timeout:3000}, async t=>{
 const {buffer,checks,original,guard}=connectionFixture(t);
 await guard.check({force:true});
 const epoch=guard.epoch;
 const entered=Promise.withResolvers(),decision=Promise.withResolvers(),delivered=Promise.withResolvers();
 const replies=[];
 const engine=new SocialEngine({buffer,connection:guard,batchMs:5,privateMinIntervalMs:0,
  decide:async()=>{entered.resolve();return decision.promise;},
  send:async(_message,text)=>{replies.push(text);delivered.resolve();}
 });
 t.after(()=>engine.stop());
 engine.receive({platform:'wechat',kind:'private',conversation_id:'123',sender_id:'123',self_id:'456',message_id:'test-1',text:'虚构测试消息',timestamp:Date.now()/1000});
 await entered.promise;
 checks.push(new Error('temporary network failure'),original);
 assert.deepEqual(await Promise.all([guard.check({force:true}),guard.check({force:true})]),[true,true]);
 assert.equal(checks.length,0);
 assert.equal(guard.epoch,epoch);
 decision.resolve('RESPOND: 收到');
 await delivered.promise;
 assert.deepEqual(replies,['收到']);
});

test('confirmed offline state, an invalid account and a new instance retain their connection boundaries',async t=>{
 const {checks,original,guard}=connectionFixture(t);
 await guard.check({force:true});
 let epoch=guard.epoch;
 checks.push({ready:false,transient:true},new Error('still offline'));
 assert.equal(await guard.check({force:true}),false);
 assert.equal(guard.epoch,++epoch);
 await guard.check({force:true});
 epoch=guard.epoch;
 checks.push({ready:false,transient:false,instanceId:'wrong-scope'},original);
 assert.equal(await guard.check({force:true}),false);
 assert.equal(checks.length,1);
 assert.equal(guard.epoch,++epoch);
 await guard.check({force:true});
 epoch=guard.epoch;
 checks.push({ready:false,transient:true},{ready:true,instanceId:'replacement'});
 assert.equal(await guard.check({force:true}),true);
 assert.equal(guard.epoch,++epoch);
 assert.equal(guard.instanceId,'replacement');
});
