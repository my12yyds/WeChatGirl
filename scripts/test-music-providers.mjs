import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createMusicConsole} from './music-console.mjs';
import {MusicPreferences} from '../packages/voice-studio/music-preferences.mjs';
import {findOrderedSong,musicFetch,prepareSong} from '../packages/voice-studio/music.mjs';
import {createPublicMedia,songLink} from '../packages/public-media/index.mjs';
import {externalMusicDetail,trackUrl} from '../packages/public-media/music-catalog.mjs';
import {voiceRequest} from '../packages/voice-studio/jobs.mjs';

const qq='00140Qhl4FpVZy',kg='FA3AAC39C127530A176D5D358A97292C';
const respond=value=>new Response(JSON.stringify(value));

test('saved search order survives reopening and skips timeouts and unrelated matches; explicit platform stays fixed',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'music-order-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const prefs=new MusicPreferences(root),previous=prefs.snapshot();
  assert.deepEqual(previous.order,['netease','qq','kugou']);
  assert.throws(()=>prefs.save({revision:previous.revision,order:['qq','qq','netease']}),/顺序/);
  prefs.save({revision:previous.revision,order:['qq','kugou','netease']});
  assert.throws(()=>prefs.save({revision:previous.revision,mode:'full'}),/已变化/);
  const reopened=new MusicPreferences(root);
  reopened.save({revision:reopened.snapshot().revision,mode:'full'});
  assert.deepEqual(reopened.snapshot().order,['qq','kugou','netease']);
  const client={search:async()=>[{id:1,name:'小星星',ar:[{name:'汪苏泷'}]}]};
  const console=createMusicConsole(root,{client,fetcher:async raw=>{
    const host=new URL(raw).hostname;
    if(host==='c.y.qq.com')throw Error('timeout');
    assert.equal(host,'songsearch.kugou.com');
    return respond({status:1,error_code:0,data:{lists:[{FileHash:kg,SongName:'另一首',SingerName:'汪苏泷'}]}});
  }});
  const found=await console.action('search',{query:'汪苏泷 小星星'});
  assert.deepEqual(found.attempts,[{platform:'qq',status:'unavailable'},{platform:'kugou',status:'empty'},{platform:'netease',status:'ready'}]);
  assert.equal(found.items[0].platform,'netease');
  assert.equal((await console.action('search',{query:'汪苏泷',provider:'kugou'})).platform,'kugou');
});

test('platform song identity is retained through link reading and point-song requests',async()=>{
  const link=trackUrl('kugou',kg);
  assert.deepEqual(songLink(link),{platform:'kugou',kind:'song',id:kg,url:link});
  assert.equal(voiceRequest({kind:'song',sourceUrl:trackUrl('qq',qq)}).sourceUrl,trackUrl('qq',qq));
  assert.throws(()=>songLink('https://www.kugou.com.evil.test/song/#hash='+kg),/INVALID/);
  const read=createPublicMedia({fetchImpl:async()=>respond({hash:kg,fileName:'歌手 - 歌名 (Live)',songName:'歌名',author_name:'歌手',timeLength:123})});
  const result=await read('read',{platform:'music',url:link});
  assert.equal(result.title,'歌名 (Live)');
  assert.equal(result.singingRequest.args.sourceUrl,link);
});

test('ordered singing skips a restricted provider and keeps the requested exact title and artist',async()=>{
  const attempted=[];
  const result=await findOrderedSong(['qq','kugou','netease'],'晴天','周杰伦',{
    search:async platform=>[{title:'晴天 (Live)',artists:['周杰伦'],id:'wrong-version'},{title:'晴天',artists:['别人'],id:'wrong-artist'},{title:'晴天',artists:['周杰伦'],id:platform}],
    detail:async(platform,id)=>{attempted.push([platform,id]);if(platform==='qq')throw Object.assign(Error(),{code:'SONG_PLATFORM_AUDIO_UNAVAILABLE'});return {platform,title:'晴天',artists:['周杰伦']};},
    find:async()=>assert.fail('the last platform should be skipped')
  });
  assert.equal(result.platform,'kugou');
  assert.deepEqual(attempted,[['qq','qq'],['kugou','kugou']]);
});

test('restricted tracks and unsafe redirects are rejected before use as audio',async()=>{
  const qqData=respond({code:0,data:[{mid:qq,title:'小星星',interval:115,pay:{pay_play:1}}]});
  await assert.rejects(externalMusicDetail('qq',qq,{audio:true,fetcher:async()=>qqData}),/SONG_PLATFORM_AUDIO_UNAVAILABLE/);
  const kgData=respond({hash:kg,songName:'小星星',timeLength:30,status:1,privilege:10,pay_type:1,url:'https://sharefs.kugou.com/trial.mp3'});
  await assert.rejects(externalMusicDetail('kugou',kg,{audio:true,fetcher:async()=>kgData}),/SONG_PLATFORM_AUDIO_UNAVAILABLE/);
  await assert.rejects(musicFetch('https://sharefs.kugou.com/audio.mp3',{
    media:true,platform:'kugou',fetcher:async()=>new Response(null,{status:302,headers:{location:'https://127.0.0.1/'}})
  }),/SONG_SOURCE_UNSAFE/);
});

test('native timeout and a broken download fall through, without replacing the requested artist',async()=>{
  const seen=[];
  const result=await findOrderedSong(['netease','qq','kugou'],'晴天','周杰伦',{
    find:async()=>{throw new DOMException('timer elapsed','TimeoutError');},
    search:async platform=>[{title:'晴天',artists:['另一位歌手'],id:'invalid'},{title:'晴天',artists:['周杰伦'],id:platform}],
    detail:async(platform,id)=>{assert.equal(platform,id);return {platform,title:'晴天',artists:['周杰伦']};},
    accept:async track=>{seen.push(track.platform);if(track.platform==='qq')throw Object.assign(Error('network'),{code:'SONG_SOURCE_INCOMPLETE'});return track;}
  });
  assert.equal(result.platform,'kugou');
  assert.deepEqual(seen,['qq','kugou']);
});

test('an explicit QQ link tries a second CDN for the same exact recording',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'qq-cdn-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const executable=path.join(root,'state/voice/engines/music/venv/Scripts/python.exe');
  fs.mkdirSync(path.dirname(executable),{recursive:true});
  fs.writeFileSync(executable,'fixture');
  const attempts=[];
  const song=await prepareSong(root,{sourceUrl:trackUrl('qq',qq),playbackMode:'preview'},{
    fetcher:async raw=>{
      const url=new URL(raw);
      if(url.hostname==='c.y.qq.com')return respond({code:0,data:[{mid:qq,title:'小星星',interval:115,pay:{pay_play:0},file:{size_96aac:5}}]});
      if(url.hostname==='u.y.qq.com')return respond({code:0,req:{code:0,data:{
        sip:['https://aqqmusic.tc.qq.com/','https://sjy6.stream.qqmusic.qq.com/'],
        midurlinfo:[{songmid:qq,result:0,purl:'C400'+qq+'.m4a?vkey=fixture'}]
      }}});
      attempts.push(url.hostname);
      if(url.hostname==='aqqmusic.tc.qq.com')return new Response(null,{status:404});
      assert.equal(url.hostname,'sjy6.stream.qqmusic.qq.com');
      return new Response('audio');
    },
    run:async(exe,args)=>{
      if(exe.endsWith('ffmpeg.exe')){
        fs.writeFileSync(args.at(-1),'');
        fs.truncateSync(args.at(-1),44100*4*60);
      }else{
        const folder=args[args.indexOf('--output')+1];
        for(const stem of ['vocals.wav','instrumental.wav'])fs.writeFileSync(path.join(folder,stem),'fixture');
      }
    }
  });
  assert.deepEqual(attempts,['aqqmusic.tc.qq.com','sjy6.stream.qqmusic.qq.com']);
  assert.equal(song.sourceId,qq);
  assert.equal(song.provider,'qq');
});

test('QQ mobile search and Musicu detail recover when the old public detail endpoint is unavailable',async()=>{
  const hits=[];
  const module='music.search.SearchCgiService';
  const row={mid:qq,id:127588982,title:'小星星',interval:115,singer:[{name:'宝宝巴士'}]};
  const fetcher=async(url,options)=>{
    const u=new URL(url);hits.push(u.hostname);
    if(u.hostname==='c.y.qq.com')throw new DOMException('legacy timed out','TimeoutError');
    assert.equal(u.hostname,'u.y.qq.com');
    const body=JSON.parse(options.body);
    if(body[module]){
      assert.equal(body[module].method,'DoSearchForQQMusicMobile');
      return respond({code:0,[module]:{code:0,data:{body:{item_song:[row]}}}});
    }
    assert.equal(body.req.param.song_id,row.id);
    return respond({code:0,req:{code:0,data:{track_info:row}}});
  };
  const music=createPublicMedia({fetchImpl:fetcher});
  const search=await music('search',{platform:'qq',query:'小星星'});
  assert.equal(search.items[0].id,qq);
  const direct=await music('read',{platform:'music',url:'https://y.qq.com/n/ryqq_v2/songDetail/127588982'});
  assert.equal(direct.singingRequest.args.sourceUrl,trackUrl('qq',qq));
  assert.deepEqual(hits,['u.y.qq.com','c.y.qq.com','u.y.qq.com']);
});

test('QQ share URL is resolved without following redirects to unrelated or internal websites',async()=>{
  const short='https://c6.y.qq.com/base/fcgi-bin/u?__=Fixture1234';
  assert.equal(voiceRequest({kind:'song',sourceUrl:short}).sourceUrl,short);
  const calls=[];
  const music=createPublicMedia({fetchImpl:async(url,options)=>{
    assert.equal(options.redirect,url===short?'manual':'error');
    calls.push(url);
    if(url===short)return new Response(null,{status:302,headers:{location:'https://y.qq.com/n/ryqq_v2/songDetail/'+qq}});
    return respond({code:0,data:[{mid:qq,title:'小星星',interval:115}]});
  }});
  assert.equal((await music('read',{platform:'music',url:short})).url,trackUrl('qq',qq));
  assert.equal(calls.length,2);
  let blocked=0;
  const attack=createPublicMedia({fetchImpl:async()=>{
    blocked++;
    return new Response(null,{status:302,headers:{location:'https://127.0.0.1/private'}});
  }});
  await assert.rejects(attack('read',{platform:'qq',url:short}),/SONG_QQ_SHARE_UNAVAILABLE/);
  assert.equal(blocked,1);
});
