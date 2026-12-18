import type {EventRecord} from "../../domain";
import {currentStorageScope,storageScopeKey} from "../../storage";

interface RecoveryBackup {id:string; createdAt:string; records:EventRecord[]}

async function database(scope:string):Promise<IDBDatabase>{
  if(!scope||currentStorageScope()!==scope)throw Error("V3_ACCOUNT_SESSION_CHANGED");
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(storageScopeKey("live-memory-history-recovery",scope),1);
    req.onupgradeneeded=()=>req.result.createObjectStore("batches",{keyPath:"id"});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      if(currentStorageScope()===scope)resolve(req.result);
      else {req.result.close();reject(Error("V3_ACCOUNT_SESSION_CHANGED"));}
    };
  });
}
export async function saveHistoryRecoveryBackup(scope:string,records:EventRecord[]):Promise<void>{
  const db=await database(scope);
  await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction("batches","readwrite");
    tx.oncomplete=()=>{db.close();resolve();};
    tx.onabort=()=>{db.close();reject(tx.error??Error("V3_RECOVERY_BACKUP_FAILED"));};
    if(currentStorageScope()!==scope){tx.abort();return;}
    const createdAt=new Date().toISOString();
    tx.objectStore("batches").add({id:createdAt+":"+crypto.randomUUID(),createdAt,records});
  });
}
export async function latestHistoryRecoveryBackup(scope:string):Promise<RecoveryBackup|null>{
  const db=await database(scope);
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("batches","readonly");
    const req=tx.objectStore("batches").openCursor(null,"prev");
    tx.oncomplete=()=>{
      db.close();
      if(currentStorageScope()!==scope)reject(Error("V3_ACCOUNT_SESSION_CHANGED"));
      else resolve(req.result?.value??null);
    };
    tx.onabort=()=>{db.close();reject(tx.error??Error("V3_RECOVERY_BACKUP_FAILED"));};
  });
}
