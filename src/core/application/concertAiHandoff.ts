import type {EventRecord,EventCategory,EventStatus,SourceChannel} from '../../domain'
import {createId} from '../../domain'
import {validateEditorRecord} from '../../ui/editorModel'

const origin='https://qi-i.github.io'
export const concertAiFields={title:'演出名称',date:'日期',time:'时间',city:'城市',venue:'场馆',address:'详细地址',artists:'艺人（每行一位）',price:'实际票价（元）',seat:'座位',companions:'同行人员（每行一位）',tags:'标签（每行一项）',note:'备注',setlist:'歌单（每行一首）',sourceUrl:'购票链接'} as const
export const concertAiChoices={
 status:{watched:'已看',planned:'待看',wish:'想看'},
 category:{concert:'演唱会',festival:'音乐节',livehouse:'Livehouse',theatre:'剧场',other:'其他'},
 sourceChannel:{'':'未记录',damai:'大麦',fenwandao:'纷玩岛',piaoxingqiu:'票星球',maoyan:'猫眼',official:'官方',onsite:'现场',transfer:'转票',other:'其他'}
}
export type ConcertAiDraft={id:string;values:Record<string,string|null>}
export function parseConcertAiDraft(data:unknown,request:string):ConcertAiDraft[]|null{
 if(typeof data!=='string'||new TextEncoder().encode(data).length>160000)return null
 try{
  const v=JSON.parse(data)
  if(v?.type!=='submission-hub:memory-draft:v1'||v.request!==request||v.committed!==false||!Array.isArray(v.records)||!v.records.length||v.records.length>20)return null
  return v.records.map((raw:unknown)=>{
   if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid row')
   const row=raw as Record<string,unknown>,values:Record<string,string|null>={}
   for(const key of Object.keys(concertAiFields)){const x=row[key];values[key]=typeof x==='string'&&x.length<=20000?x:null}
   for(const [key,choices] of Object.entries(concertAiChoices)){const x=row[key];values[key]=typeof x==='string'&&Object.prototype.hasOwnProperty.call(choices,x)?x:null}
   return {id:createId('record'),values}
  })
 }catch{return null}
}
export function reviewedConcertRecord(draft:ConcertAiDraft):EventRecord{
 const v=draft.values
 const text=(key:string)=>(v[key]??'').trim()
 const list=(key:string)=>{const values=text(key).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);if(values.length>100||values.some(x=>x.length>500))throw Error('列表过长：'+key);return values}
 for(const [key,choices] of Object.entries(concertAiChoices))if(typeof v[key]!=='string'||!Object.prototype.hasOwnProperty.call(choices,v[key]))throw Error('请核对并选择 '+key)
 if(text('title').length>500)throw Error('演出名称过长')
 const time=text('time');if(time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('时间必须为 HH:mm')
 const sourceUrl=text('sourceUrl')
 if(sourceUrl){
  try{
   const parsed=new URL(sourceUrl)
   if(!/^https?:\/\//i.test(sourceUrl)||sourceUrl.length>3000||!parsed.hostname||parsed.username||parsed.password||/\s/.test(sourceUrl))throw Error('Invalid URL')
  }catch{throw Error('购票链接必须为有效 HTTP(S) 地址，不得包含账号凭据')}
 }
 const priceText=text('price');if(priceText&&!/^\d+(?:\.\d+)?$/.test(priceText))throw Error('票价必须为非负数字')
 const price=priceText?Number(priceText):null
 const artists=list('artists'),stamp=new Date().toISOString()
 const record:EventRecord={schemaVersion:2,id:draft.id,title:text('title'),category:v.category as EventCategory,status:v.status as EventStatus,recordState:'normal',date:text('date'),time:time||undefined,city:text('city'),venue:text('venue'),address:text('address')||undefined,artists,lineup:artists.map(name=>({name,role:'artist'})),price,seat:text('seat')||undefined,companions:list('companions'),tags:list('tags'),note:text('note')||undefined,setlist:list('setlist'),sourceChannel:v.sourceChannel as SourceChannel,sourceUrl:sourceUrl||undefined,media:[],favorite:false,colors:['#101418','#dfff4f'],createdAt:stamp,updatedAt:stamp}
 const error=validateEditorRecord(record);if(error)throw Error(error)
 return record
}
export async function requestConcertAiDraft(canReceive:()=>boolean):Promise<ConcertAiDraft[]>{
 if(window.location.origin!==origin||!window.location.pathname.startsWith('/live-memory/')||!canReceive())throw Error('共享 AI 回传仅支持正式登录的 Live Memory 站点')
 const request=Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>String.fromCharCode(x)).join('')
 const nonce=btoa(request).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
 const url=new URL(origin+'/submission-hub/')
 url.search=new URLSearchParams({memory_bridge:'1',request:nonce,origin}).toString();url.hash='memory-ai'
 const popup=window.open(url.href,'live_memory_ai_'+nonce)
 if(!popup)throw Error('浏览器阻止了 AI 识别窗口，请允许弹出窗口')
 return new Promise((resolve,reject)=>{
  let timer:number,timeout:number
  const clean=()=>{window.clearInterval(timer);window.clearTimeout(timeout);window.removeEventListener('message',receive)}
  const fail=(msg:string)=>{clean();reject(Error(msg))}
  const receive=(e:MessageEvent)=>{
   if(e.origin!==origin||e.source!==popup)return
   if(!canReceive()){fail('演出账号已切换，拒绝接收草稿');return}
   const rows=parseConcertAiDraft(e.data,nonce);if(!rows)return
   clean()
   try{popup.postMessage(JSON.stringify({type:'live-memory:draft-received:v1',request:nonce}),origin)}catch{/* receipt is not a write */}
   resolve(rows)
  }
  window.addEventListener('message',receive)
  timer=window.setInterval(()=>{if(!canReceive())fail('演出账号已切换，拒绝接收草稿');else if(popup.closed)fail('识别窗口已关闭，未接收草稿')},1000)
  timeout=window.setTimeout(()=>fail('识别窗口已超时，未接收草稿'),15*60*1000)
 })
}
