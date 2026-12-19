import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {windowsPowerShellExecutable,windowsPowerShellEnvironment} from './console-process.mjs';
import {hookProfile} from './hook-profiles.mjs';
const execute=promisify(execFile);
export const BUNDLED_WECHAT_VERSION='4.2.0.12';
export function clientCatalog(result){
  const clients=(result.clients??[]).map(row=>{
    const profile=hookProfile(row.version),supported=!!profile;
    const intact=row.architecture==='x64'&&row.signed===true&&row.coreSigned===true&&row.coreVersion===row.version;
    const current=profile?.loader==='explicit-text';
    const nativeReady=profile?.loader==='explicit-text-42012'?result.hook42012Ready===true:current?result.currentReady===true:result.nativeReady===true;
    const canLaunch=supported&&intact&&nativeReady;
    const canOpenStandalone=intact&&row.bundled===true&&row.version===BUNDLED_WECHAT_VERSION;
    const canProbeForeground=intact&&row.running===true;
    const status=!intact?'客户端文件、架构或腾讯签名不匹配。':
      ['4.2.1.57','4.2.0.12'].includes(row.version)&&!supported?'此版本可检查前台会话、消息和输入控件。当前无匹配的原生组件，自动收发不可用。':
      !supported?'此版本没有匹配组件。自动读取与回复尚未验证，不能作为助手连接使用。可单独检查前台控件。':
      !nativeReady?'匹配的发送组件未准备完成。':
      profile?.loader==='explicit-text-42012'?'支持后台文字、图片、原生 GIF 和语音；普通文件与引用仍需其他发送方式。群聊真实 @ 尚未在本地验收。':current?'支持文字、群 @ 和图片。原生语音和图库表情需检查对应发送组件是否就绪。普通文件可启用前台兼容发送。':'版本、核心文件、腾讯签名及发送组件均匹配。支持指定图库表情原生发送。';
    return {...row,supported,intact,canLaunch,canOpenStandalone,canProbeForeground,tool:canLaunch?'wechat-hook-'+row.version:null,status};
  });
  return {expectedVersion:BUNDLED_WECHAT_VERSION,clients,bundled:clients.find(row=>row.bundled)??null,
    conflict:clients.some(row=>row.running&&!row.bundled),message:'内置客户端独立保存，不替换系统微信；首次使用仍需登录。其他微信正在运行时，请先保存工作并从其托盘退出。'};
}
export function createClientDetector(root,{scan,now=Date.now}={}){
  let pending,cached,at=0;
  scan??=async()=>{const {stdout}=await execute(windowsPowerShellExecutable(),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./wechat-clients.ps1',import.meta.url)),'-Root',root],{cwd:root,windowsHide:true,shell:false,env:windowsPowerShellEnvironment(),encoding:'utf8',timeout:20000,maxBuffer:256*1024});return JSON.parse(stdout.replace(/^\uFEFF/,''));};
  return {inspect({force=false}={}){if(pending)return pending;if(!force&&cached&&now()-at<15000)return Promise.resolve(cached);pending=Promise.resolve().then(scan).then(result=>{cached=clientCatalog(result);at=now();return cached;}).finally(()=>{pending=null;});return pending;}};
}
