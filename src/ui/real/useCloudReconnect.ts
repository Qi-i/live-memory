import {useCallback,useEffect,useRef,useState} from "react";
import type {SyncStatusMessage} from "../../core/application/auditSyncReadOnly";

export type CloudConnectionPhase="connecting"|"ready"|"failed"|"legacy";
type Connection={scope:string;phase:CloudConnectionPhase;issue?:SyncStatusMessage};

/** Keep a single reconnect path for manual retry, network recovery and the timer.
 * This retries account verification only; it never triggers an archive write. */
export function useCloudReconnect(scope:string){
  const [attempt,setAttempt]=useState(0);
  const [state,setState]=useState<Connection>();
  const active=useRef<Connection>();
  const begin=useCallback(()=>{
    const next:Connection={scope,phase:"connecting"};
    active.current=next;setState(next);
    return {
      finish(phase:Exclude<CloudConnectionPhase,"connecting">,issue?:SyncStatusMessage){
        if(active.current!==next)return;
        // Update the reference before React renders so two retry sources cannot
        // enqueue duplicate attempts against the same settled connection.
        const settled={scope,phase,issue};
        active.current=settled;setState(settled);
      },
      cancel(){if(active.current===next)active.current=undefined;},
    };
  },[scope]);
  const retry=useCallback((allowLegacy=false)=>{
    const last=active.current;
    if(!scope||last?.scope!==scope||!navigator.onLine||
      !(last.phase==="failed"||(allowLegacy&&last.phase==="legacy")))return;
    const next:Connection={scope,phase:"connecting"};
    active.current=next;setState(next);setAttempt(n=>n+1);
  },[scope]);
  useEffect(()=>{
    if(!scope)return;
    const reconnect=()=>retry();
    window.addEventListener("online",reconnect);
    const timer=window.setInterval(()=>{if(!document.hidden)reconnect();},30_000);
    return ()=>{window.removeEventListener("online",reconnect);window.clearInterval(timer);};
  },[scope,retry]);
  return {connection:state?.scope===scope?state:undefined,attempt,begin,retry};
}
