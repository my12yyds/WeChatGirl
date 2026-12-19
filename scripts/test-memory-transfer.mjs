import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {PeopleMemory} from '../packages/plugin-api/people-memory.mjs';
import {createMemoryTransfer} from './memory-transfer.mjs';
import {consoleRoute} from '../public/console/layout-model.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const NOW=Date.parse('2026-12-07T08:00:00Z');
const chat='wechat:private:123',outside='wechat:group:456';
function fixture(t,id,wxid='wxid_test_fixture',groups=[]){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'memory-transfer-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const folder=path.join(root,'state/weflow');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'active-account.json'),JSON.stringify({id}));
  fs.writeFileSync(path.join(folder,'reader-accounts.json'),JSON.stringify({entries:{[id]:{reader:{myWxid:wxid,decryptKey:'fixture-never-export'}}}}));
  const config={wechat:{whitelist:{private:['123'],groups}}};
  const service=createMemoryTransfer({root,configFor:()=>config,now:()=>NOW});
  const memory=new PeopleMemory({root,accountScope:hash(id),accountId:id,now:()=>NOW});
  return {service,memory,root};
}
const senderId='wxid_fixture_sender';
function note(id,overrides={}){
  return {id:hash(id),evidenceId:hash('evidence-'+id),text:'我喜欢薄荷茶',at:NOW-2000,expiresAt:NOW+86400000,chat,
    visibility:'person',evidence:'fixture-raw-evidence',...overrides};
}
const turn={conversationKey:chat,peopleObservations:[{senderId,name:'测试人物',evidenceId:hash('new turn'),at:NOW,text:'我喜欢薄荷茶'}]};

test('moves same-account facts and events across data paths, masks raw evidence, and recalls by the original sender',t=>{
  const from='a'.repeat(64),to='b'.repeat(64);
  const origin=fixture(t,from,undefined,['456']),target=fixture(t,to);
  const personId=hash(from+'\0'+senderId);
  const records=[note('fact',{pinned:true}),note('event',{text:'我们周六约好了打游戏',episode:{state:'planned',topic:'打游戏',day:'2026-12-12',when:'周六',observedAt:NOW}}),note('outside',{chat:outside})];
  origin.memory.write({version:1,accountId:from,usage:{},people:{[personId]:{id:personId,names:['测试人物'],archiveIds:[hash(senderId)],notes:records}}});
  const exportAll=origin.service.exportPack({scope:from});
  assert(!JSON.stringify(exportAll).includes('fixture-raw-evidence'));
  assert(!JSON.stringify(exportAll).includes('fixture-never-export'));
  assert.equal(origin.service.exportPack({scope:from,chat}).people[0].notes.length,2);
  const payload={scope:to,pack:exportAll};
  const preview=target.service.preview(payload);
  assert.equal(preview.added,2);
  assert.equal(preview.skippedChats,1);
  assert.equal(Object.keys(target.memory.read().people).length,0);
  assert.equal(target.service.apply({...payload,revision:preview.revision,confirmed:true}).added,2);
  const result=target.memory.recall(turn)[0];
  assert.equal(result.id,personId);
  assert.equal(result.notes.length,2);
  assert(result.notes.every(n=>n.visibility==='chat'));
  assert.equal(target.service.preview(payload).duplicates,2);
  assert.equal(target.memory.recall({...turn,peopleObservations:[{...turn.peopleObservations[0],senderId:'unrelated'}]})[0].notes.length,0);
});
test('rejects different accounts, requires a current preview and refuses to revive forgotten facts',t=>{
  const scope='d'.repeat(64),other='c'.repeat(64);
  const origin=fixture(t,scope),target=fixture(t,other),mismatch=fixture(t,'e'.repeat(64),'wxid_different');
  const id=hash(scope+'\0'+senderId),records=[note('fact',{deletedAt:NOW-100})];
  origin.memory.write({version:1,accountId:scope,usage:{},people:{[id]:{id,names:['测试人物'],archiveIds:[hash(senderId)],notes:records}}});
  const pack=origin.service.exportPack({scope});
  assert.throws(()=>mismatch.service.preview({scope:'e'.repeat(64),pack}),/其他微信账号/);
  const payload={scope:other,pack},preview=target.service.preview(payload);
  assert.throws(()=>target.service.apply({...payload,revision:preview.revision}),/重新预览/);
  assert.throws(()=>target.service.apply({...payload,pack:{...pack,people:[]},revision:preview.revision,confirmed:true}),/重新预览/);
  target.service.apply({...payload,revision:preview.revision,confirmed:true});
  assert.equal(target.memory.capture(turn).saved,0);
  assert.equal(target.memory.recall(turn)[0].notes.length,0);
  assert.deepEqual(consoleRoute('#memory/transfer'),{page:'memory',section:'transfer'});
});

test('console protects export and import and returns counts without returning any memory during preview',async t=>{
  const {createConsole}=await import('./console-server.mjs');
  const scope='f'.repeat(64),{root,memory}=fixture(t,scope);
  fs.mkdirSync(path.join(root,'config'));
  const config=JSON.parse(fs.readFileSync(new URL('../config/wechatagent.example.json',import.meta.url),'utf8'));
  config.wechat.whitelist={private:['123'],groups:[]};
  fs.writeFileSync(path.join(root,'config/wechatagent.json'),JSON.stringify(config));
  const id=hash(scope+'\0'+senderId);
  memory.write({version:1,accountId:scope,usage:{},people:{[id]:{id,names:[],notes:[note('http')]}}});
  const app=createConsole({root,port:0,fetchImpl:async()=>{throw Error('No network expected');}});
  await app.start();
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.server.address().port,info=await(await fetch(base+'/api/info')).json();
  const route=base+'/api/memory/transfer/';
  const post=(action,data,authorized=true)=>fetch(route+action,{method:'POST',body:JSON.stringify(data),
    headers:{'Content-Type':'application/json',...(authorized?{'x-console-token':info.token}:{})}});
  assert.equal((await post('export',{scope},false)).status,401);
  const exported=await post('export',{scope});
  assert.equal(exported.status,200);
  const pack=await exported.json();
  const viewed=await post('preview',{scope,pack});
  assert.equal(viewed.status,200);
  const preview=await viewed.json();
  assert.equal(preview.duplicates,1);
  assert.equal(preview.people,undefined);
  assert.equal((await post('apply',{scope,pack,revision:preview.revision,confirmed:true},false)).status,401);
  assert.equal((await post('apply',{scope,pack,revision:preview.revision,confirmed:true})).status,200);
});
