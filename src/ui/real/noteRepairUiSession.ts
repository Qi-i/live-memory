import type {NotePlan} from "../../core/application/repairTemplateNotes";

type UiState={
  plan:NotePlan|null;undo:NotePlan|null;chosen:string[];
  info:string;busy:boolean;open:boolean;
};
const empty=():UiState=>({plan:null,undo:null,chosen:[],info:"",busy:false,open:false});

/** The settings drawer temporarily unmounts during a normal same-owner reload.
 * Keep its exact preview/verified undo plan in the authenticated workspace's
 * memory, not localStorage or a global cache. Scope or epoch changes erase it. */
export class NoteRepairUiSession {
  private state:UiState=empty();
  private live=true;
  private readonly listeners=new Set<()=>void>();
  constructor(readonly scope:string,readonly epoch:number){}
  getSnapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>this.listeners.delete(listener);};
  update(change:Partial<UiState>){
    if(!this.live)return;
    this.state={...this.state,...change};
    this.listeners.forEach(fn=>fn());
  }
  begin(){
    if(!this.live||this.state.busy)return null;
    const before=this.state;
    this.update({busy:true,info:""});
    return before;
  }
  finish(){this.update({busy:false});}
  retire(){
    // Called by the owning view as the scope/epoch changes. Do not deliver
    // an old account's late network receipt or retain its record IDs.
    this.live=false;
    this.state=empty();
    this.listeners.clear();
  }
}

export function keepNoteRepairSession(previous:NoteRepairUiSession|null,scope:string,epoch:number){
  if(previous&&previous.scope===scope&&previous.epoch===epoch)return previous;
  previous?.retire();
  return new NoteRepairUiSession(scope,epoch);
}
