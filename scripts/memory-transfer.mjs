import crypto from 'node:crypto';
import {PeopleMemory} from '../packages/plugin-api/people-memory.mjs';
import {activeReaderAccount,cachedReaderAccount} from './reader-account-state.mjs';

export const MEMORY_TRANSFER_LIMIT=6*1024*1024;
const format='wechatgirl-people-memory';
const hex=/^[a-f0-9]{64}$/;
const chatKey=/^wechat:(private|group):[1-9]\d{0,15}$/;
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const fault=(message,status=400)=>Object.assign(Error(message),{status});
const invalid=()=>fault('记忆包格式无效或内容超出限制。请使用 WeChatGirl 导出的 JSON 文件。');
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const text=(value,max)=>typeof value==='string'&&value.length<=max&&!!value.trim();
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
const visibility=value=>value==='chat'||value==='person';
const episodeStates=['planned','completed','cancelled'];

function cleanNote(note){
  if(!record(note)||!hex.test(note.id??'')||!hex.test(note.evidenceId??'')||
    !chatKey.test(note.chat??'')||!text(note.text,500)||!time(note.at)||!time(note.expiresAt)||!visibility(note.visibility))throw invalid();
  const result={id:note.id,evidenceId:note.evidenceId,chat:note.chat,text:note.text,at:note.at,expiresAt:note.expiresAt,visibility:note.visibility};
  for(const key of ['modifiedAt','deletedAt','correctedAt']){
    if(note[key]==null)continue;
    if(!time(note[key]))throw invalid();
    result[key]=note[key];
  }
  if(typeof note.pinned==='boolean')result.pinned=note.pinned;
  if(hex.test(note.supersededBy??''))result.supersededBy=note.supersededBy;
  if(Number.isSafeInteger(note.version)&&note.version>0)result.version=note.version;
  if(note.episode!==undefined){
    const e=note.episode;
    if(!record(e)||!episodeStates.includes(e.state)||!text(e.topic,500)||!time(e.observedAt)||!(e.day===''||/^\d{4}-\d{2}-\d{2}$/.test(e.day??'')))throw invalid();
    result.episode={state:e.state,topic:e.topic,day:e.day,when:text(e.when,100)?e.when:'',observedAt:e.observedAt};
    if(hex.test(e.updatedFrom??''))result.episode.updatedFrom=e.updatedFrom;
  }
  if(note.history!==undefined){
    if(!Array.isArray(note.history)||note.history.length>8)throw invalid();
    result.history=note.history.map(h=>{
      if(!record(h)||!text(h.text,500)||!visibility(h.visibility)||!time(h.at))throw invalid();
      return {text:h.text,visibility:h.visibility,pinned:h.pinned===true,deletedAt:time(h.deletedAt)?h.deletedAt:null,at:h.at,
        reason:text(h.reason,100)?h.reason:'迁移记录',version:Number.isSafeInteger(h.version)&&h.version>0?h.version:1,
        ...(episodeStates.includes(h.episodeState)?{episodeState:h.episodeState}:{})};
    });
  }
  return result;
}
function cleanPerson(person){
  if(!record(person)||!hex.test(person.id??'')||!Array.isArray(person.names)||person.names.length>5||
    !person.names.every(name=>typeof name==='string'&&name.length<=80)||!Array.isArray(person.notes)||person.notes.length>256)throw invalid();
  const aliases=person.archiveIds??[];
  if(!Array.isArray(aliases)||aliases.length>20||aliases.some(id=>!hex.test(id??'')))throw invalid();
  const notes=person.notes.map(cleanNote);
  if(new Set(notes.map(note=>note.id)).size!==notes.length)throw invalid();
  return {id:person.id,names:person.names.filter(Boolean),archiveIds:[...new Set(aliases)],notes,
    ...(time(person.firstSeenAt)?{firstSeenAt:person.firstSeenAt}:{}),...(time(person.lastSeenAt)?{lastSeenAt:person.lastSeenAt}:{})};
}
function readPackage(pack){
  if(!record(pack)||pack.format!==format||pack.version!==1||!hex.test(pack.binding??'')||!hex.test(pack.profile??'')||
    !Array.isArray(pack.people)||pack.people.length>1000)throw invalid();
  const people=pack.people.map(cleanPerson);
  if(new Set(people.map(person=>person.id)).size!==people.length)throw invalid();
  return {binding:pack.binding,profile:pack.profile,people};
}
const sameFact=(a,b)=>a.chat===b.chat&&a.text===b.text&&(a.episode?.day??null)===(b.episode?.day??null);
function merge(data,people,allowed,moved){
  const stats={added:0,duplicates:0,skippedChats:0,ambiguous:0,tombstones:0};
  const aliases=new Map();
  function index(person){
    for(const alias of person.archiveIds??[]){
      if(!aliases.has(alias))aliases.set(alias,new Set());
      aliases.get(alias).add(person.id);
    }
  }
  Object.values(data.people).forEach(index);
  for(const incoming of people){
    const notes=incoming.notes.filter(note=>allowed.has(note.chat));
    stats.skippedChats+=incoming.notes.length-notes.length;
    if(!notes.length)continue;
    const matches=new Set(incoming.archiveIds.flatMap(alias=>[...(aliases.get(alias)??[])]));
    if(data.people[incoming.id])matches.add(incoming.id);
    if(matches.size>1||moved&&!matches.size&&!incoming.archiveIds.length){stats.ambiguous+=notes.length;continue;}
    const known=data.people[[...matches][0]];
    if(!known&&Object.keys(data.people).length>=1000)throw fault('导入后人物数量超过上限，原数据保留。');
    const person=known??{...incoming,notes:[],migrationAliases:true};
    for(const note of notes){
      const existing=person.notes.find(local=>local.id===note.id||sameFact(local,note));
      if(existing){
        // A forgotten note in either copy must not come back through migration.
        if(note.deletedAt&&!existing.deletedAt){
          existing.deletedAt=note.deletedAt;
          stats.tombstones++;
        }else stats.duplicates++;
        continue;
      }
      if(person.notes.length>=256)throw fault('导入后有人物记忆超过容量，原数据保留。');
      person.notes.push({...note,visibility:'chat'});
      if(note.deletedAt)stats.tombstones++;
      else stats.added++;
    }
    if(!known){data.people[person.id]=person;index(person);}
  }
  return stats;
}
export function createMemoryTransfer({root,configFor,now=Date.now}){
  function current(expected){
    const id=activeReaderAccount(root).id;
    if(!hex.test(id)||id!==expected)throw fault('请先连接并验证微信，账号切换后需要刷新页面。',409);
    // This identifier remains stable if the same account moves to a new data path.
    const wxid=cachedReaderAccount(root,id)?.reader?.myWxid;
    if(typeof wxid!=='string'||!/^[a-z0-9_-]{1,128}$/i.test(wxid))throw fault('请重新验证当前微信账号，完成后即可迁移。',409);
    const whitelist=configFor().wechat.whitelist??{};
    const allowed=new Set(['private','groups'].flatMap(kind=>(whitelist[kind]??[]).map(key=>'wechat:'+(kind==='groups'?'group':'private')+':'+key)).filter(key=>chatKey.test(key)));
    return {binding:digest('wechatgirl-memory-transfer-v1\0'+wxid.toLowerCase()),profile:digest(id),allowed,
      memory:new PeopleMemory({root,accountScope:digest(id),accountId:id,now})};
  }
  function exportPack({scope,chat=''}={}){
    const {binding,profile,allowed,memory}=current(scope);
    if(chat&&!allowed.has(chat))throw fault('该聊天不在当前允许范围。',403);
    const people=Object.values(memory.read().people).map(person=>cleanPerson({...person,notes:person.notes.filter(note=>allowed.has(note.chat)&&(!chat||chat===note.chat))})).filter(person=>person.notes.length);
    return {format,version:1,binding,profile,exportedAt:now(),people};
  }
  function inspect({scope,pack,revision,confirmed}={},apply=false){
    const {binding,profile,allowed,memory}=current(scope),input=readPackage(pack);
    if(input.binding!==binding)throw fault('记忆包属于其他微信账号。请使用同一个微信账号验证后导入。',403);
    const run=()=>{
      const data=memory.read(),proof=digest(JSON.stringify([scope,[...allowed].sort(),input,data.people]));
      if(apply&&(confirmed!==true||revision!==proof))throw fault('记忆、账号或允许范围已经变化，请重新预览。',409);
      const stats=merge(data,input.people,allowed,input.profile!==profile);
      if(Buffer.byteLength(JSON.stringify(data,null,2)+'\n')>4*1024*1024)throw fault('导入后记忆文件超过 4 MB，原数据保留。');
      if(apply&&(stats.added||stats.tombstones)){current(scope);memory.write(data);}
      return {revision:proof,...stats};
    };
    try{return apply?memory.mutate(run):run();}
    catch(error){
      if(error.message==='PEOPLE_MEMORY_BUSY')throw fault('记忆正在更新，请稍后重试。',409);
      if(error.status)throw error;
      throw fault('无法读取或保存记忆。原数据保留。',409);
    }
  }
  return {exportPack,preview:body=>inspect(body),apply:body=>inspect(body,true)};
}
