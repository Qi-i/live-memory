import {solveTiling,type TilingItem,type TilingOptions} from "./ratioTiling.mjs";
self.onmessage=(event:MessageEvent<{items:TilingItem[];options:TilingOptions}>)=>{
  try{self.postMessage({result:solveTiling(event.data.items,event.data.options)})}
  catch(error){self.postMessage({error:error instanceof Error?error.message:"排版失败"})}
};
