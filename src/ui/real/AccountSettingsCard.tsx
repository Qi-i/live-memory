import {useEffect,useState} from "react";
import type {AppSettings} from "../../domain";
import {viewLabels} from "../../domain";
import {currentStorageScope,readSettings} from "../../storage";
import {fileToAvatar} from "../../media";
import {friendlySupabaseErrorMessage,getLinkedProviders,hasPersonalCloudConnection,linkGithubIdentity,signInStorageWithAccount,updateAccountPassword} from "../../supabase";

type Props={settings:AppSettings;deviceOnly:boolean;onSave:(settings:AppSettings)=>Promise<void>;onExit:()=>Promise<void>};
/** Uses the same account profile, preferences and personal-cloud binding as the other archive layout. */
export function AccountSettingsCard({settings,deviceOnly,onSave,onExit}:Props){
  const [draft,setDraft]=useState(settings);
  const [password,setPassword]=useState("");
  const [linked,setLinked]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const scope=currentStorageScope();
  useEffect(()=>{setDraft(settings)},[settings]);
  useEffect(()=>{
    let alive=true;
    if(!deviceOnly)void getLinkedProviders(settings).then(rows=>{if(alive&&currentStorageScope()===scope)setLinked(rows.includes("github"));}).catch(()=>{});
    return ()=>{alive=false};
  },[scope,deviceOnly,settings.account.username]);
  async function run(task:()=>Promise<void>,success:string){
    if(busy)return;
    setBusy(true);setMessage("");
    try{if(currentStorageScope()!==scope)throw Error("账号已切换");await task();if(currentStorageScope()===scope)setMessage(success);}
    catch(e){if(currentStorageScope()===scope)setMessage(friendlySupabaseErrorMessage(e,"操作未完成"));}
    finally{setBusy(false)}
  }
  const account=(patch:Partial<AppSettings["account"]>)=>setDraft(value=>({...value,account:{...value.account,...patch}}));
  const cloud=(patch:Partial<AppSettings["supabase"]>)=>setDraft(value=>({...value,supabase:{...value.supabase,...patch}}));
  function saveAccountFields(fields:Partial<AppSettings["account"]>,success:string){
    return run(()=>{const current=readSettings();return onSave({...current,account:{...current.account,...fields}});},success);
  }
  const saveProfile=()=>saveAccountFields({nickname:draft.account.nickname,avatarUrl:draft.account.avatarUrl},"个人资料已保存");
  const [profileOpen,setProfileOpen]=useState(false);
  const [securityOpen,setSecurityOpen]=useState(false);
  const [cloudOpen,setCloudOpen]=useState(false);
  return <>
    <details className="settings-entry settings-disclosure" onToggle={e=>setProfileOpen(e.currentTarget.open)}>
      <summary><strong>个人资料</strong><span>{draft.account.nickname||"编辑资料"}</span></summary>
      {profileOpen&&<div className="settings-form"><label>昵称<input value={draft.account.nickname} onChange={e=>account({nickname:e.target.value})}/></label>
        <div className="settings-row"><span>头像</span><label className="settings-file-action"><span>选择照片</span><input aria-label="头像" type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void run(async()=>{const avatarUrl=await fileToAvatar(file);if(currentStorageScope()===scope)account({avatarUrl});},"头像已选择，请保存资料");}}/></label></div>
        <div className="settings-actions"><button type="button" disabled={busy} onClick={()=>void saveProfile()}>保存资料</button></div>
      </div>}
    </details>
    {!deviceOnly&&<details className="settings-entry settings-disclosure" onToggle={e=>{setSecurityOpen(e.currentTarget.open);if(!e.currentTarget.open)setPassword("");}}>
      <summary><strong>账号安全</strong><span>管理</span></summary>
      {securityOpen&&<div className="settings-form">
        <label>备用邮箱<input type="email" value={draft.account.recoveryEmail} onChange={e=>account({recoveryEmail:e.target.value})}/></label>
        <div className="settings-actions"><button type="button" disabled={busy} onClick={()=>void saveAccountFields({recoveryEmail:draft.account.recoveryEmail},"备用邮箱已保存")}>保存备用邮箱</button>
          <button type="button" disabled={busy||linked} onClick={()=>void run(async()=>{await linkGithubIdentity(readSettings());},"已发起 GitHub 绑定")}>{linked?"GitHub 已绑定":"绑定 GitHub"}</button></div>
        <label>新密码<input type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
        <div className="settings-actions"><button type="button" disabled={busy||password.length<8} onClick={()=>void run(async()=>{await updateAccountPassword(readSettings(),password);setPassword("");},"密码已更新")}>更新密码</button></div>
      </div>}
    </details>}
    {!deviceOnly&&<details className="settings-entry settings-disclosure" onToggle={e=>setCloudOpen(e.currentTarget.open)}>
      <summary><strong>个人云端</strong><span>{hasPersonalCloudConnection(settings)?"已连接":"未连接"}</span></summary>
      {cloudOpen&&<div className="settings-form">
        <label>项目 URL<input type="url" value={draft.supabase.url} onChange={e=>cloud({url:e.target.value,ownerKey:""})}/></label>
        <label>公开连接密钥<input type="password" autoComplete="off" value={draft.supabase.anonKey} onChange={e=>cloud({anonKey:e.target.value,ownerKey:""})}/></label>
        <label>图片空间<input value={draft.supabase.mediaBucket} onChange={e=>cloud({mediaBucket:e.target.value})}/></label>
        <label className="settings-check"><input type="checkbox" checked={draft.supabase.syncMedia} onChange={e=>cloud({syncMedia:e.target.checked})}/>同步图片</label>
        <div className="settings-actions"><button type="button" disabled={busy||!draft.supabase.url||!draft.supabase.anonKey} onClick={()=>void run(async()=>{const result=await signInStorageWithAccount({...readSettings(),storageMode:"supabase",supabase:draft.supabase});if(currentStorageScope()!==scope)throw Error("账号已切换");await onSave(result.settings);},"个人云端连接已保存")}>连接个人云端</button>
        <button type="button" disabled={busy} onClick={()=>void run(()=>onSave({...readSettings(),supabase:draft.supabase}),"连接设置已保存")}>保存连接设置</button></div>
      </div>}
    </details>}
    <section className="settings-entry settings-row"><h3>{deviceOnly?"本机档案":"当前账号"}</h3><button type="button" disabled={busy} onClick={()=>void run(onExit,"")}>{deviceOnly?"关闭本机档案":"退出账号"}</button></section>
    {message&&<p className="settings-entry settings-wide" role="status">{message}</p>}
  </>;
}

export function ArchiveViewSettings({settings,onSave}:Pick<Props,"settings"|"onSave">){
  const [view,setView]=useState(settings.defaultView);
  const [columns,setColumns]=useState(settings.posterColumns);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const scope=currentStorageScope();
  useEffect(()=>{setView(settings.defaultView);setColumns(settings.posterColumns)},[settings.defaultView,settings.posterColumns]);
  async function save(){
    if(busy||currentStorageScope()!==scope)return;
    setBusy(true);setMessage("");
    try{await onSave({...readSettings(),defaultView:view,posterColumns:columns});if(currentStorageScope()===scope)setMessage("显示设置已保存");}
    catch(e){if(currentStorageScope()===scope)setMessage(friendlySupabaseErrorMessage(e,"显示设置未保存"));}
    finally{setBusy(false);}
  }
  return <section className="settings-entry v3-common-settings">
    <h3>档案视图</h3>
    <div className="settings-inline">
      <label>默认视图<select value={view} onChange={e=>setView(e.target.value as AppSettings["defaultView"])}>{Object.entries(viewLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>海报每行数量<select value={columns} onChange={e=>setColumns(Number(e.target.value))}>{Array.from({length:11},(_,i)=>i+2).map(n=><option key={n} value={n}>{n} 张</option>)}</select></label>
      <button type="button" disabled={busy} onClick={()=>void save()}>保存显示设置</button>
    </div>
    {message&&<p role="status">{message}</p>}
  </section>;
}
