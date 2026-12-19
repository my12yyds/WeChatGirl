import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {PluginBundles,pluginPackages} from './plugin-bundles.mjs';import {PluginInstaller} from '../packages/plugin-api/installer.mjs';import {configuration,scanPlugins} from '../packages/plugin-api/catalog.mjs';import {PluginProcess} from '../packages/plugin-api/process.mjs';import {unpackZip,packZip} from '../packages/plugin-api/zip.mjs';
const project=path.resolve(import.meta.dirname,'..');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'plugin-bundle-'));fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/wechatagent.json'),JSON.stringify({wechat:{whitelist:{private:[],groups:[]}}}));const installer=new PluginInstaller(root);t.after(()=>{installer.dispose();fs.rmSync(root,{recursive:true,force:true});});return {root,installer,bundles:new PluginBundles(root,project,installer),bytes:fs.readFileSync(path.join(project,'optional-extensions/packages',pluginPackages(project).all.file))};}
test('one-click bundle import leaves every new plugin disabled, with no permissions or chats, and skips existing code',t=>{const f=fixture(t),preview=f.bundles.inspect({zip:f.bytes.toString('base64')});assert(preview.isBundle);const result=f.bundles.install({ticket:preview.ticket,revision:preview.revision,confirmed:true});assert.equal(result.failed,0);assert.equal(result.installed,pluginPackages(project).entries.length);for(const row of Object.values(configuration(f.root).config.plugins)){assert.equal(row.enabled,false);assert.deepEqual(row.permissions,[]);assert.deepEqual(row.chats,[]);}const original=fs.readFileSync(path.join(f.root,'plugins/voice-studio/index.mjs'));const second=f.bundles.inspect({zip:f.bytes.toString('base64')}),again=f.bundles.install({ticket:second.ticket,revision:second.revision,confirmed:true});assert.equal(again.installed,0);assert.equal(again.skipped,result.installed);assert(fs.readFileSync(path.join(f.root,'plugins/voice-studio/index.mjs')).equals(original));});
test('a tampered nested plugin is refused before installation',t=>{const f=fixture(t),files=unpackZip(f.bytes,{allowContainer:true}),plugin=files.find(f=>f.name.endsWith('.zip'));plugin.data=Buffer.from('replaced plugin');assert.throws(()=>f.bundles.inspect({zip:packZip(files).toString('base64')}),/校验失败/);assert.equal(Object.keys(configuration(f.root).config.plugins).length,0);});
test('every distributed plugin starts in its isolated worker and registers a valid host contract',async t=>{
  const f=fixture(t),preview=f.bundles.inspect({zip:f.bytes.toString('base64')});
  const installed=f.bundles.install({ticket:preview.ticket,revision:preview.revision,confirmed:true});
  assert.equal(installed.failed,0);
  const items=scanPlugins(f.root);assert.equal(items.length,pluginPackages(project).entries.length);
  for(const item of items)await t.test(item.id,async()=>{
    assert.equal(item.invalid,undefined);
    const worker=new PluginProcess(item);
    try{await worker.start(5000);assert.equal(worker.closed,false);assert(Array.isArray(worker.tools));assert(Array.isArray(worker.actions));}
    finally{await worker.dispose();}
  });
});
