// The host handles commands and outgoing messages before invoking a model.
export function setup(api) {
  api.registerAction({id:'settings',description:'检查群聊闭嘴的默认配置；不会发送消息或修改静音状态。',parameters:{type:'object',properties:{},additionalProperties:false},execute:async ctx=>{
    const settings=ctx.config();
    return {content:JSON.stringify({defaultMode:settings.defaultMode,defaultMinutes:settings.defaultMinutes,maxMinutes:settings.maxMinutes,useAssistantAdministrators:settings.useAssistantAdministrators,extraOperatorCount:settings.extraOperators?.length??0})};
  }});
}
