import type {EventRecord} from './domain'
export type SignedLink={url:string;expiresAt:number}
export function createScopedSignedLinkCache(captureScope:()=>()=>boolean,limit?:number):(client:object)=>{get(key:string,now?:number):SignedLink|undefined;set(key:string,entry:SignedLink):void}
export function signedLinkMatchesConnection(src:string,endpoint:string,bucket:string,path:string):boolean
export function mergeRefreshedMedia(current:EventRecord[],before:EventRecord[],after:EventRecord[]):EventRecord[]
