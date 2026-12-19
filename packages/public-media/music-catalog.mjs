import {createHash,randomInt} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

export const MUSIC_PROVIDERS=Object.freeze({netease:'网易云音乐',qq:'QQ 音乐',kugou:'酷狗音乐'});
export const DEFAULT_MUSIC_ORDER=Object.freeze(Object.keys(MUSIC_PROVIDERS));
export const validMusicOrder=order=>Array.isArray(order)&&order.length===DEFAULT_MUSIC_ORDER.length&&new Set(order).size===order.length&&order.every(p=>Object.hasOwn(MUSIC_PROVIDERS,p));
export const validTrackId=(platform,id)=>typeof id==='string'&&({netease:/^[1-9]\d{0,15}$/,qq:/^[a-zA-Z0-9]{10,20}$/,kugou:/^[A-Fa-f0-9]{32}$/}[platform]?.test(id)??false);
export function trackUrl(platform,id){
  if(!validTrackId(platform,id))throw failure('MEDIA_LINK_INVALID');
  if(platform==='qq')return 'https://y.qq.com/n/ryqq/songDetail/'+id;
  if(platform==='kugou')return 'https://www.kugou.com/song/#hash='+id.toUpperCase();
  return 'https://music.163.com/song?id='+id;
}
export function externalTrackLink(platform,u){
  let id;
  if(platform==='qq'&&['c.y.qq.com','c6.y.qq.com'].includes(u.hostname)&&u.pathname==='/base/fcgi-bin/u'){
    const code=u.searchParams.get('__');
    if(/^[A-Za-z0-9_-]{6,64}$/.test(code??''))return {kind:'song',unresolved:'share',url:'https://'+u.hostname+u.pathname+'?__='+code};
  }
  if(platform==='qq'&&['y.qq.com','i.y.qq.com'].includes(u.hostname)){
    id=/^\/n\/(?:ryqq|ryqq_v2)\/songDetail\/([a-zA-Z0-9]+)\/?$/.exec(u.pathname)?.[1];
    if(['/n/yqq/song/','/v8/playsong.html','/n2/m/share/details/song.html'].includes(u.pathname))
      id=u.searchParams.get('songmid')??u.searchParams.get('songid')??u.searchParams.get('id');
    if(/^[1-9]\d{0,14}$/.test(id??''))return {kind:'song',unresolved:'numeric',id,url:'https://y.qq.com/n/ryqq/songDetail/'+id};
    id??=/^\/n\/yqq\/song\/([a-zA-Z0-9]+)\.html$/.exec(u.pathname)?.[1];
  }
  if(platform==='kugou'&&['www.kugou.com','m.kugou.com'].includes(u.hostname)&&['/song/','/song','/play/info/'].includes(u.pathname)){
    id=(u.searchParams.get('hash')??new URLSearchParams(u.hash.slice(1)).get('hash'))?.toUpperCase();
  }
  return {kind:'song',id,url:trackUrl(platform,id)};
}
export const failure=code=>Object.assign(Error(code),{code});
const clean=value=>String(value??'').replace(/<[^>]*>/g,'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,150);
const people=values=>Array.isArray(values)?values.map(clean).filter(Boolean).slice(0,16):[];
const seconds=value=>Number.isFinite(Number(value))&&Number(value)>0?Number(value):0;
const endpoint=(base,params)=>base+'?'+new URLSearchParams(params);
const qqSearch='https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
const qqDetail='https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg';
const qqPlayer='https://u.y.qq.com/cgi-bin/musicu.fcg';
const kgSearch='https://songsearch.kugou.com/song_search_v2';
const kgWebPlayer='https://wwwapi.kugou.com/play/songinfo';
const kgDetail='https://m.kugou.com/app/i/getSongInfo.php';
export function externalMediaHost(platform,host){
  if(platform==='qq')return ['aqqmusic.tc.qq.com','streamoc.music.tc.qq.com'].includes(host)||/^[a-z0-9-]+\.stream\.qqmusic\.qq\.com$/.test(host);
  return platform==='kugou'&&['sharefs.kugou.com','webfs.kugou.com','fs.w.kugou.com'].includes(host);
}
async function request(url,fetcher,signal,platform,{method='GET',payload,cookie,timeout=4500}={}){
  const response=await fetcher(url,{method,body:payload,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(timeout),...(signal?[signal]:[])]),
    headers:{Referer:platform==='qq'?'https://y.qq.com/':'https://www.kugou.com/','User-Agent':'Mozilla/5.0',Accept:'application/json',...(cookie?{Cookie:cookie}:{}),...(payload?{'Content-Type':'application/json'}:{})}});
  if(!response.ok){await response.body?.cancel();throw failure('MEDIA_PLATFORM_UNAVAILABLE');}
  const chunks=[];let count=0;
  for await(const chunk of response.body){count+=chunk.length;if(count>1024*1024)throw failure('MEDIA_RESPONSE_TOO_LARGE');chunks.push(Buffer.from(chunk));}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function track(platform,id,title,artists,album,duration){
  if(!validTrackId(platform,id)||!clean(title))return null;
  return {platform,id,title:clean(title),artists,artist:artists.join(' / '),album:clean(album),durationSeconds:seconds(duration),url:trackUrl(platform,id),kind:'song'};
}
export function neteaseSearchTracks(songs){
  return songs.flatMap(song=>{
    if(!Number.isSafeInteger(song.id))return [];
    const item=track('netease',String(song.id),song.name,people((song.ar??song.artists??[]).map(a=>a.name)),(song.al??song.album)?.name,Number(song.dt??song.duration??0)/1000);
    return item?[item]:[];
  });
}
async function qqSearchRows(query,limit,{fetcher,signal}){
  const module='music.search.SearchCgiService';
  for(const method of ['DoSearchForQQMusicMobile','DoSearchForQQMusicDesktop','DoSearchForQQMusicMobile']){
    try{
      const payload=JSON.stringify({[module]:{module,method,param:{search_type:0,query,page_num:1,num_per_page:limit}}});
      const data=await request(qqPlayer,fetcher,signal,'qq',{method:'POST',payload,timeout:2100}), block=data[module];
      const rows=block?.data?.body?.item_song??block?.data?.body?.song?.list;
      if(data.code===0&&block?.code===0&&Array.isArray(rows))return rows;
      if(data.code===2001||block?.code===2001)await delay(300,undefined,{signal});
    }catch{signal?.throwIfAborted();}
  }
  const legacy=await request(endpoint(qqSearch,{w:query,format:'json',n:limit,p:1}),fetcher,signal,'qq',{timeout:2300});
  return legacy.code===0?legacy.data?.song?.list:null;
}
export async function searchExternalMusic(platform,query,limit,{fetcher=fetch,signal}={}){
  if(!['qq','kugou'].includes(platform)||typeof query!=='string'||!query.trim()||query.length>100||!Number.isInteger(limit)||limit<1||limit>20)throw failure('MEDIA_REQUEST_INVALID');
  let rows;
  if(platform==='qq')rows=await qqSearchRows(query,limit,{fetcher,signal});
  else{
    const data=await request(endpoint(kgSearch,{keyword:query,pagesize:limit,page:1}),fetcher,signal,platform);
    rows=data.status===1&&data.error_code===0?data.data?.lists:null;
  }
  if(!Array.isArray(rows))throw failure('MEDIA_PLATFORM_UNAVAILABLE');
  const seen=new Set();
  return rows.slice(0,limit).flatMap(row=>{
    const item=platform==='qq'?track(platform,row.mid??row.songmid,row.title??row.name??row.songname,people(row.singer?.map(s=>s.name)),row.album?.name??row.albumname,row.interval):
      track(platform,row.FileHash?.toUpperCase(),row.SongName,people(String(row.SingerName??'').split(/\s*[、／]\s*|\s+\/\s+/)),row.AlbumName,row.Duration);
    if(!item||seen.has(item.id))return [];
    seen.add(item.id);return [item];
  });
}
const searchText=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
function relevantTrack(track,query){
  const tokens=query.split(/[\s《》“”]+/u).map(searchText).filter(Boolean);
  const fields=[track.title,track.artist,track.album].map(searchText);
  return tokens.length&&(
    tokens.every(token=>fields.some(value=>value.includes(token)))||
    fields[0]&&[fields[0]+fields[1],fields[1]+fields[0]].includes(tokens.join(''))
  );
}
export async function orderedMusicSearch(query,{order,limit=10,search,signal,requireRelevant=false}){
  const attempts=[];
  for(const platform of order){
    signal?.throwIfAborted();
    try{
      const found=await search(platform,query,limit,{signal});
      const items=requireRelevant?found.filter(item=>relevantTrack(item,query)):found;
      attempts.push({platform,status:items.length?'ready':'empty'});
      if(items.length)return {platform,items,attempts,status:'ready'};
    }catch(error){if(signal?.aborted)throw error;attempts.push({platform,status:'unavailable'});}
  }
  return {items:[],attempts,status:attempts.some(a=>a.status==='empty')?'empty':'restricted'};
}
async function qqDetailRow(id,numeric,{fetcher,signal}){
  const matches=row=>numeric?String(row?.id)===id:row?.mid===id;
  const query=numeric?{songid:id}:{songmid:id};
  let legacyError;
  try{
    const data=await request(endpoint(qqDetail,{...query,format:'json'}),fetcher,signal,'qq',{timeout:1800});
    const row=data.code===0&&Array.isArray(data.data)?data.data.find(matches):null;
    if(row)return row;
  }catch(error){signal?.throwIfAborted();legacyError=error;}
  const payload=JSON.stringify({comm:{ct:24,cv:0},req:{module:'music.pf_song_detail_svr',method:'get_song_detail_yqq',param:{song_type:0,song_id:numeric?Number(id):0,song_mid:numeric?'':id}}});
  const data=await request(qqPlayer,fetcher,signal,'qq',{method:'POST',payload});
  const row=data.req?.data?.track_info;
  if(data.code===0&&data.req?.code===0&&matches(row))return row;
  if(legacyError&&data.code!==0)throw legacyError;
  throw failure('SONG_EXACT_MATCH_NOT_FOUND');
}
export async function resolveQqSongLink(link,{fetcher=fetch,signal}={}){
  let current=link;
  const budget=AbortSignal.any([AbortSignal.timeout(5500),...(signal?[signal]:[])]);
  for(let hop=0;current.unresolved==='share'&&hop<3;hop++){
    const response=await fetcher(current.url,{redirect:'manual',signal:budget});
    const location=response.headers.get('location');
    await response.body?.cancel();
    if(!location||response.status<300||response.status>=400)throw failure('SONG_QQ_SHARE_UNAVAILABLE');
    const target=new URL(location,current.url);
    if(target.protocol!=='https:'||target.username||target.password||target.port)throw failure('SONG_QQ_SHARE_UNAVAILABLE');
    try{current={...externalTrackLink('qq',target),platform:'qq'};}catch{throw failure('SONG_QQ_SHARE_UNAVAILABLE');}
  }
  if(current.unresolved==='share')throw failure('SONG_QQ_SHARE_UNAVAILABLE');
  if(current.unresolved!=='numeric')return current;
  const row=await qqDetailRow(current.id,true,{fetcher,signal:budget});
  if(!validTrackId('qq',row?.mid)||/^\d+$/.test(row.mid))throw failure('SONG_EXACT_MATCH_NOT_FOUND');
  return {kind:'song',platform:'qq',id:row.mid,url:trackUrl('qq',row.mid),qqRow:row};
}
export async function checkQqAccess(auth,{fetcher=fetch,signal}={}){
  const payload=JSON.stringify({
    comm:{uin:auth.userId,ct:24,cv:0,format:'json',authst:auth.key,tmeLoginType:auth.loginType},
    req:{module:'VipLogin.VipLoginInter',method:'vip_login_base',param:{}}
  });
  const result=await request(qqPlayer,fetcher,signal,'qq',{method:'POST',payload,cookie:auth.cookie});
  const data=result.req?.data;
  if(result.code!==0||result.req?.code!==0||!data?.identity)return {qqMembership:'unknown'};
  return {qqMembership:Number(data.identity.vip)>0||Number(data.identity.svip)>0||Number(data.svip)>0?'active':'not-reported'};
}
function kugouWebQuery(id,session,now){
  // This is the public web player's request checksum. Device values come from the user's actual sign-in session.
  const values={srcappid:'2919',clientver:'20000',clienttime:now,appid:1014,platid:4,
    mid:session.mid,uuid:session.mid,dfid:session.dfid,userid:session.userId,token:session.token,hash:id};
  const salt='NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';
  const sorted=Object.keys(values).sort().map(key=>key+'='+values[key]).join('');
  return {...values,signature:createHash('md5').update(salt+sorted+salt).digest('hex')};
}
async function kugouAccountTrack(item,session,{fetcher,signal}){
  const result=await request(endpoint(kgWebPlayer,kugouWebQuery(item.id,session,Date.now())),fetcher,signal,'kugou');
  const row=result.data;
  if(result.status!==1||result.err_code!==0||String(row?.hash??row?.Hash??'').toUpperCase()!==item.id)throw failure('SONG_ACCOUNT_AUDIO_UNAVAILABLE');
  if(Number(row.is_free_part)>0||Number(row.is_preview)>0)throw failure('SONG_TRIAL_ONLY');
  const duration=Number(row.timelength)/1000,expectedBytes=Number(row.filesize);
  if(!row.play_url||!Number.isFinite(duration)||duration<=0||!Number.isSafeInteger(expectedBytes)||expectedBytes<=0||
     item.durationSeconds&&Math.abs(item.durationSeconds-duration)>2)throw failure('SONG_ACCOUNT_AUDIO_UNAVAILABLE');
  return {...item,durationSeconds:duration,sourceUrl:item.url,url:checkedAudio('kugou',row.play_url),expectedBytes};
}
export async function externalMusicDetail(platform,id,{fetcher=fetch,signal,audio=false,accounts,qqRow}={}){
  if(!['qq','kugou'].includes(platform)||!validTrackId(platform,id))throw failure('MEDIA_LINK_INVALID');
  if(platform==='qq'){
    const row=qqRow?.mid===id?qqRow:await qqDetailRow(id,false,{fetcher,signal});
    const item=track(platform,id,row.title??row.name,people(row.singer?.map(s=>s.name)),row.album?.name,row.interval);
    if(!item)throw failure('SONG_EXACT_MATCH_NOT_FOUND');
    if(!audio)return item;
    const paid=row.pay?.pay_play!==0;
    let session;
    try{session=await accounts?.session(platform);}catch(error){
      if(paid||error.code!=='MUSIC_ACCOUNT_STORAGE_FAILED')throw error;
    }
    if(!session&&paid)throw failure(accounts?'SONG_PLATFORM_LOGIN_REQUIRED':'SONG_PLATFORM_AUDIO_UNAVAILABLE');
    if(!item.durationSeconds)throw failure('SONG_PLATFORM_AUDIO_UNAVAILABLE');
    const mediaMid=validTrackId('qq',row.file?.media_mid)?row.file.media_mid:id;
    const formats=new Map([
      ['C400'+mediaMid+'.m4a',Number(row.file?.size_96aac)],
      ['M500'+mediaMid+'.mp3',Number(row.file?.size_128mp3)],
      ['M800'+mediaMid+'.mp3',Number(row.file?.size_320mp3)],
    ].filter(([,size])=>Number.isSafeInteger(size)&&size>0));
    if(!formats.size)throw failure('SONG_PLATFORM_AUDIO_UNAVAILABLE');

    async function play(auth,module,method){
      const uin=auth?.userId??'0',filename=[...formats.keys()];
      const data={req:{module,method,param:{guid:String(randomInt(1e9,1e10)),filename,
        songmid:filename.map(()=>id),songtype:filename.map(()=>0),uin,loginflag:auth?1:0,platform:'20',xcdn:1}},
        comm:{uin,format:'json',ct:24,cv:0,...(auth?{authst:auth.key,tmeLoginType:auth.loginType??2}:{})}};
      const payload=JSON.stringify(data);
      const player=auth?await request(qqPlayer,fetcher,signal,platform,{method:'POST',payload,cookie:auth.cookie}):
        await request(endpoint(qqPlayer,{data:payload}),fetcher,signal,platform);
      const stream=player.req?.data;
      if(player.code!==0||player.req?.code!==0||!Array.isArray(stream?.sip)||!Array.isArray(stream.midurlinfo))return [];
      const streams=[];
      for(const file of formats.keys()){
        const row=stream.midurlinfo.find(entry=>entry.songmid===id&&entry.result===0&&typeof entry.purl==='string'&&entry.purl.startsWith(file+'?'));
        if(!row||row.freeTrialInfo||row.is_free_part)continue;
        for(const origin of stream.sip.slice(0,3)){
          try{
            const url=checkedAudio(platform,new URL(row.purl,origin).href);
            if(!streams.some(entry=>entry.url===url))streams.push({url,expectedBytes:formats.get(file)});
          }catch{}
        }
      }
      return streams;
    }
    const attempts=session?[[session,'vkey.GetVkeyServer','CgiGetVkey'],[session,'music.vkey.GetEVkey','CgiGetEVkey']]:[];
    if(!paid)attempts.push([null,'vkey.GetVkeyServer','CgiGetVkey']);
    let responded=false,lastError;
    for(const args of attempts){
      signal?.throwIfAborted();
      try{
        const streams=await play(...args);
        responded=true;
        if(streams.length)return {...item,sourceUrl:item.url,...streams[0],audioAlternatives:streams.slice(1)};
      }catch(error){lastError=error;}
    }
    signal?.throwIfAborted();
    if(!responded&&lastError)throw lastError;
    throw failure(session?'SONG_ACCOUNT_AUDIO_UNAVAILABLE':'SONG_PLATFORM_AUDIO_UNAVAILABLE');
  }
  const row=await request(endpoint(kgDetail,{cmd:'playInfo',hash:id}),fetcher,signal,platform);
  if(row.hash?.toUpperCase()!==id.toUpperCase())throw failure('SONG_EXACT_MATCH_NOT_FOUND');
  const artists=people(row.authors?.map(a=>a.author_name));
  const prefix=String(row.author_name??row.singerName??'')+' - ';
  const title=prefix.length>3&&row.fileName?.startsWith(prefix)?row.fileName.slice(prefix.length):row.songName;
  const item=track(platform,id.toUpperCase(),title,artists.length?artists:people([row.author_name??row.singerName]),row.album_name,row.timeLength);
  if(!item)throw failure('SONG_EXACT_MATCH_NOT_FOUND');
  if(!audio)return item;
  if(row.status!==1||row.privilege!==0||row.pay_type!==0||!item.durationSeconds||!row.url){
    const session=await accounts?.session(platform);
    if(!session)throw failure(accounts?'SONG_PLATFORM_LOGIN_REQUIRED':'SONG_PLATFORM_AUDIO_UNAVAILABLE');
    return kugouAccountTrack(item,session,{fetcher,signal});
  }
  return {...item,sourceUrl:item.url,url:checkedAudio(platform,row.url),expectedBytes:Number(row.fileSize)};
}
function checkedAudio(platform,raw){
  const url=new URL(raw);
  if(url.protocol==='http:')url.protocol='https:';
  if(url.protocol!=='https:'||url.username||url.password||url.port||!externalMediaHost(platform,url.hostname))throw failure('SONG_SOURCE_UNSAFE');
  return url.href;
}
