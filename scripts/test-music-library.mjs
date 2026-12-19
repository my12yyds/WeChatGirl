import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {SavedSongs} from '../packages/voice-studio/saved-songs.mjs';import {MusicLibrary} from '../packages/voice-studio/library.mjs';import {MusicPreferences} from '../packages/voice-studio/music-preferences.mjs';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'music-library-'));fs.mkdirSync(path.join(root,'state/weflow'),{recursive:true});fs.mkdirSync(path.join(root,'state/voice/outgoing'),{recursive:true});fs.writeFileSync(path.join(root,'state/weflow/active-account.json'),JSON.stringify({id:'a'.repeat(64)}));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const saved=new SavedSongs(root);let sequence=1;function add(title,{parts=1,at=Date.now()}={}){const sourceId=String(sequence++),rows=[];for(let i=0;i<parts;i++){const bytes=Buffer.concat([Buffer.from([2]),Buffer.from('#!SILK_V3'),Buffer.from(title+i)]),md5=crypto.createHash('md5').update(bytes).digest('hex');fs.writeFileSync(path.join(root,'state/voice/outgoing',md5+'.silk'),bytes);const m=saved.save({kind:'song',title,style:'cute',playbackMode:parts>1?'full':'preview'},{},{md5,size:bytes.length,durationMs:50000},Buffer.alloc(50000*48),{sourceId,title,segmentIndex:i,segmentCount:parts,seriesId:crypto.createHash('sha256').update(title).digest('hex')});m.savedAt=at;fs.writeFileSync(path.join(saved.folder(),m.id+'.json'),JSON.stringify(m));rows.push(m);}return rows;}return {root,saved,library:new MusicLibrary(root),add};}
test('a full song is one library entry and deleting it removes every part',t=>{const f=fixture(t),rows=f.add('虚构完整歌曲',{parts:3}),list=f.library.list();assert.equal(list.length,1);assert.equal(list[0].segmentCount,3);assert.equal(list[0].durationSeconds,150);assert.equal(list[0].title,'虚构完整歌曲');assert.equal(f.library.remove([{id:list[0].id,kind:'rendered-song'}]).deleted,1);assert.equal(f.library.list().length,0);for(const row of rows)for(const ext of ['json','silk','wav'])assert(!fs.existsSync(path.join(f.saved.folder(),row.id+'.'+ext)));});
test('retention counts songs rather than parts, prunes oldest, and keeps imported source files',t=>{const f=fixture(t);f.add('旧歌',{parts:3,at:1});f.add('新歌',{at:2});const source=path.join(f.root,'state/voice/songs');fs.mkdirSync(source);fs.writeFileSync(path.join(source,'vocal.json'),JSON.stringify({title:'导入人声'}));fs.writeFileSync(path.join(source,'vocal.wav'),'private-source-fixture');const prefs=new MusicPreferences(f.root);prefs.save({revision:prefs.snapshot().revision,maxSongs:1});assert.equal(f.library.enforceLimit().deleted,1);assert.equal(f.library.list().filter(s=>s.kind==='rendered-song')[0].title,'新歌');assert(fs.existsSync(path.join(source,'vocal.wav')));});
test('active delivery protects all parts and a failed selection cannot delete an unrelated song',t=>{const f=fixture(t),rows=f.add('正在投递',{parts:2});const jobs=path.join(f.root,'state/voice/jobs');fs.mkdirSync(jobs);fs.writeFileSync(path.join(jobs,'b'.repeat(64)+'.json'),JSON.stringify({id:'b'.repeat(64),version:1,key:'wechat:private:1',accountScope:'a'.repeat(64),pluginId:'voice-studio',state:'prepared',request:{kind:'song',style:'cute',title:'正在投递'},createdAt:Date.now(),deadlineAt:Date.now()+60000,segmentProofs:rows.map(m=>({savedSongId:m.id}))}));const item=f.library.list()[0];assert(item.busy);assert.throws(()=>f.library.remove([{id:item.id,kind:item.kind}]),/暂不能删除/);assert.equal(f.library.list().length,1);assert.throws(()=>f.library.remove([{id:'../escape',kind:'vocal-source'}]),/有效/);});
test('the authenticated export combines original WAV parts in playback order',async t=>{
 const f=fixture(t),rows=f.add('本地翻唱',{parts:2});
 const parts=rows.map((row,index)=>{
  const audioPath=path.join(f.saved.folder(),row.id+'.wav'),part=fs.readFileSync(audioPath);
  part.writeInt16LE(index+1,44);
  fs.writeFileSync(audioPath,part);
  fs.writeFileSync(path.join(f.saved.folder(),row.id+'.json'),JSON.stringify({...row,wavSha256:crypto.createHash('sha256').update(part).digest('hex')}));
  return part;
 });
 const {createConsole}=await import('./console-server.mjs');
 const app=createConsole({root:f.root,port:0});
 const {port}=await app.start();
 t.after(()=>app.close());
 const base='http://127.0.0.1:'+port,url=base+'/api/voice-studio/song-wav?id='+rows[0].id;
 assert.equal((await fetch(url)).status,401);
 const {token}=await(await fetch(base+'/api/info')).json(),headers={'x-console-token':token};
 const response=await fetch(url,{headers});
 assert.equal(response.status,200);
 assert.equal(response.headers.get('content-type'),'audio/wav');
 const wav=Buffer.from(await response.arrayBuffer());
 assert.equal(wav.readUInt32LE(40),wav.length-44);
 assert.deepEqual(wav.subarray(44),Buffer.concat(parts.map(part=>part.subarray(44))));
 assert.equal((await fetch(base+'/api/voice-studio/song-wav?id=../escape',{headers})).status,400);
 fs.appendFileSync(path.join(f.saved.folder(),rows[1].id+'.wav'),Buffer.from([0,0]));
 assert.equal((await fetch(url,{headers})).status,409);
});
