import test from 'node:test';
import assert from 'node:assert/strict';
import {clientCatalog,createClientDetector} from './wechat-clients.mjs';
import {renderClientResult,wechatClientsCard} from '../public/console/wechat-clients.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createConsole} from './console-server.mjs';
import {hookAccountProblem} from './wechat-account-check.mjs';
const verified={path:'C:/WeChatGirl/Weixin.exe',version:'4.1.10.27',coreVersion:'4.1.10.27',architecture:'x64',signed:true,coreSigned:true,bundled:true,configured:true};
function launchButtonFixture({standalone=false,conflict=false}={}){
 const source=fs.readFileSync(new URL('../public/console/console.js',import.meta.url),'utf8');
 const handler=source.match(/async function openMatchingWeChat\(button\) \{[\s\S]*?\n\}/)?.[0];assert(handler);
 const calls=[],errors=[],client={path:'C:/fixture/Weixin.exe',version:'4.2.0.12',canLaunch:true,configured:false};
 const state={config:{hook:{expectedVersion:'4.1.15.13',wechatExecutable:'old'},fixture:'preserve'},revision:'previous'};
 const context={state,structuredClone,hasDraft:()=>false,toast:message=>errors.push(message),updateDraftUI:()=>calls.push('draft'),runAction:async action=>calls.push(action),api:async(route,body)=>{
   calls.push(route);
   if(route==='/api/wechat-clients?refresh=1')return {clients:[client,...(conflict?[{running:true,path:'C:/other/Weixin.exe'}]:[])],bundled:client};
   if(route==='/api/config'){assert.equal(body.revision,'previous');return {config:body.config,revision:'saved'};}
   if(route==='/api/wechat-clients/open-bundled')return {alreadyRunning:false};
   throw Error('Unexpected request');
 }};
 vm.runInNewContext(handler+';globalThis.launch=openMatchingWeChat;',context);
 const button={dataset:{wechatCompatibleOpen:client.path},hasAttribute:()=>standalone,isConnected:true,disabled:false};
 return {calls,errors,state,button,launch:()=>context.launch(button)};
}
test('the actual version-card handler refreshes detection, saves the selected version and opens its sender',async()=>{
 const f=launchButtonFixture();await f.launch();assert.deepEqual(f.errors,[]);
 assert.deepEqual(f.calls,['/api/wechat-clients?refresh=1','/api/config','draft','wechat-open']);
 assert.equal(f.state.config.hook.expectedVersion,'4.2.0.12');assert.equal(f.state.config.fixture,'preserve');assert.equal(f.button.disabled,false);
});
test('the actual version-card handler blocks conflicting clients before saving or launching',async()=>{
 const f=launchButtonFixture({conflict:true});await f.launch();assert.deepEqual(f.calls,['/api/wechat-clients?refresh=1']);assert.match(f.errors[0],/系统托盘/);assert.equal(f.state.config.hook.expectedVersion,'4.1.15.13');
});
test('the standalone bundled button preserves the configured assistant binding',async()=>{
 const f=launchButtonFixture({standalone:true});await f.launch();assert.deepEqual(f.calls,['/api/wechat-clients/open-bundled']);assert.equal(f.state.config.hook.expectedVersion,'4.1.15.13');assert.equal(f.button.disabled,false);
});
test('only the complete signed matching client selects the bundled sender',()=>{
 const result=clientCatalog({nativeReady:true,clients:[verified,{...verified,path:'C:/system/Weixin.exe',version:'4.2.1.52',coreVersion:'4.2.1.52',bundled:false,running:true}]});
 assert.equal(result.bundled.canLaunch,true);assert.equal(result.bundled.tool,'wechat-hook-4.1.10.27');assert.equal(result.conflict,true);assert.equal(result.clients[1].canLaunch,false);assert.equal(result.clients[1].tool,null);
 assert.equal(result.bundled.canProbeForeground,false);
 assert.equal(result.clients[1].canProbeForeground,true);
 const newest=renderClientResult({...result,clients:[result.clients[1]]},String);
 assert.match(newest,/data-wechat-foreground-check/);
 assert.doesNotMatch(newest,/data-wechat-compatible-open/);
 for(const change of [{signed:false},{coreSigned:false},{coreVersion:'4.1.15.13'},{architecture:'x86'}])assert.equal(clientCatalog({nativeReady:true,clients:[{...verified,...change}]}).bundled.canLaunch,false);
 assert.equal(clientCatalog({nativeReady:false,clients:[verified]}).bundled.canLaunch,false);
});
test('the newer profile requires its own sender and only the exact verified client is selectable',()=>{
 for(const version of ['4.1.15.13','4.1.15.56']){
  const data=clientCatalog({nativeReady:true,clients:[{...verified,version,coreVersion:version}]});assert.equal(data.bundled.canLaunch,false);assert.equal(data.bundled.tool,null);
  assert.match(data.bundled.status,version==='4.1.15.13'?/发送组件未准备/:/没有匹配组件/);
 }
 const current={...verified,version:'4.1.15.13',coreVersion:'4.1.15.13',bundled:false};
 const candidate=clientCatalog({currentReady:true,clients:[current,{...current,version:'4.1.15.56',coreVersion:'4.1.15.56'},{...current,coreSigned:false}]});
 assert.deepEqual(candidate.clients.map(row=>row.canLaunch),[true,false,false]);
 const bundled=clientCatalog({currentReady:true,clients:[{...current,bundled:true}]});
 assert.equal(bundled.expectedVersion,'4.2.0.12');
 assert.equal(bundled.bundled.canLaunch,true);
 assert.equal(bundled.bundled.tool,'wechat-hook-4.1.15.13');
 assert.match(renderClientResult(candidate,String),/使用并打开 4\.1\.15\.13/);
 assert.equal(clientCatalog({clients:[]}).bundled,null);
});
test('new sender must attest its exact profile and match exactly one reader account',()=>{
 const version='4.1.15.13';
 const health={integration:'WeChatAgent-1',backend:'wechat-hook',startupState:'ready',version,
  profile:'4.1.15.13-media-mentions-v2',loaderInit:'worker-path-v1',nativeTextSend:true,databaseAccounts:['test-account']};
 assert.equal(hookAccountProblem(health,'test-account',version),'');
 assert.equal(hookAccountProblem({...health,profile:'4.1.15.13-text-v1'},'test-account',version),'HOOK_PROFILE_MISMATCH');
 assert.equal(hookAccountProblem({...health,loaderInit:undefined},'test-account',version),'HOOK_PROFILE_MISMATCH');
 assert.equal(hookAccountProblem(health,'test-account','4.1.15.56'),'HOOK_VERSION_MISMATCH');
 assert.equal(hookAccountProblem({...health,databaseAccounts:['test-account','other']},'test-account',version),'HOOK_MULTIPLE_ACCOUNT_DATABASES');
});
test('detection coalesces concurrent scans, caches results and permits an explicit refresh',async()=>{
 let count=0;const detector=createClientDetector('unused',{scan:async()=>{count++;return {clients:[verified],nativeReady:true}}});
 await Promise.all([detector.inspect(),detector.inspect()]);assert.equal(count,1);await detector.inspect();assert.equal(count,1);await detector.inspect({force:true});assert.equal(count,2);
});
test('version cards escape executable metadata and provide a disabled startup button until verified',()=>{
 const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const markup=renderClientResult(clientCatalog({clients:[{...verified,path:'<img src=x onerror=bad>'}],nativeReady:true}),esc);
 assert.ok(markup.includes('&lt;img'));assert.ok(!markup.includes('<img'));assert.match(wechatClientsCard(),/data-wechat-bundled-open disabled/);
 assert.match(markup,/使用并打开 4\.1\.10\.27（原生图库表情）/);
 const unavailable=renderClientResult(clientCatalog({clients:[verified],nativeReady:false}),esc);
 assert.doesNotMatch(unavailable,/data-wechat-compatible-open/);
});
test('the live version-detection endpoint requires the console token and serves its UI module',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wechat-client-api-'));
 fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/wechatagent.json'),JSON.stringify({runtime:{python:'fixture-python'},wechat:{whitelist:{private:[],groups:[]}}}));
 let scans=0;const app=createConsole({root,port:0,wechatClientScan:async()=>{scans++;return {clients:[verified],nativeReady:true}}});
 const address=await app.start(),base='http://127.0.0.1:'+address.port;
 t.after(()=>{app.close();assert.ok(root.startsWith(os.tmpdir()+path.sep));fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});});
 assert.equal((await fetch(base+'/api/wechat-clients')).status,401);assert.equal(scans,0);
 const info=await(await fetch(base+'/api/info')).json();
 const reply=await fetch(base+'/api/wechat-clients',{headers:{'x-console-token':info.token}});assert.equal(reply.status,200);assert.equal((await reply.json()).bundled.canLaunch,true);
 const asset=await fetch(base+'/wechat-clients.mjs');assert.equal(asset.status,200);assert.match(asset.headers.get('content-type'),/javascript/);
 const check=await fetch(base+'/api/sending-mode/check',{method:'POST',headers:{'x-console-token':info.token,'content-type':'application/json'},body:JSON.stringify({clientPath:verified.path})});
 assert.equal(check.status,409);
 for(const confirm of [false,true]){
   const response=await fetch(base+'/api/sending-mode/helper-test',{method:'POST',headers:{'x-console-token':info.token,'content-type':'application/json'},body:JSON.stringify({clientPath:verified.path,confirm})});
   assert.equal(response.status,409);
   const watch=await fetch(base+'/api/sending-mode/watch',{method:'POST',headers:{'x-console-token':info.token,'content-type':'application/json'},body:JSON.stringify({clientPath:verified.path,confirm})});
   assert.equal(watch.status,409);
 }
});

test('4.2.1.57 offers only a user-confirmed foreground check on verified running clients',()=>{
  const v='4.2.1.57',row={...verified,version:v,coreVersion:v,bundled:false,running:true};
  for(const [patch,enabled] of [[{},true],[{running:false},false],[{signed:false},false],[{coreSigned:false},false],[{coreVersion:'4.2.1.52'},false]]){
    const data=clientCatalog({clients:[{...row,...patch}],currentReady:true,nativeReady:true});
    assert.equal(data.clients[0].canLaunch,false);
    assert.equal(renderClientResult(data,String).includes('data-helper-test'),enabled);
    assert.equal(renderClientResult(data,String).includes('data-helper-model'),enabled);
  }
});

test('4.2.0.12 is a signed standalone bundle, never mapped to an older native sender',()=>{
 const row={...verified,version:'4.2.0.12',coreVersion:'4.2.0.12',running:true};
 for(const patch of [{},{coreSigned:false},{signed:false},{coreVersion:'4.1.15.13'},{architecture:'x86'}]){
   const data=clientCatalog({clients:[{...row,...patch}],nativeReady:true,currentReady:true});
   assert.equal(data.bundled.canOpenStandalone,Object.keys(patch).length===0);
   assert.equal(data.bundled.canLaunch,false);
   assert.equal(data.bundled.tool,null);
   assert.equal(renderClientResult(data,String).includes('data-helper-model'),Object.keys(patch).length===0);
 }
});
