import {useState} from "react";
import type {ImportInstructionApproval,ImportInstructionResult} from "../../core/application/cleanImportInstructions";

export function ImportInstructionCleanup({preview,clean,disabled}:{
  preview:()=>Promise<{approvals:ImportInstructionApproval[];skipped:number}>;
  clean:(approved:readonly ImportInstructionApproval[])=>Promise<ImportInstructionResult>;
  disabled:boolean;
}){
  const [review,setReview]=useState<Awaited<ReturnType<typeof preview>>|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const scan=async()=>{
    setReview(null);setMessage("");setBusy(true);
    try{setReview(await preview());}
    catch{setMessage("暂时无法检查导入说明。");}
    finally{setBusy(false);}
  };
  const apply=async()=>{
    if(!review?.approvals.length)return;
    setBusy(true);setMessage("");
    try{
      const result=await clean(review.approvals);
      setMessage([
        `已清除 ${result.updated} 条导入说明。`,
        result.skipped?`${result.skipped} 条档案已变化，已跳过。`:"",
        result.localPending?`${result.localPending} 条网页版本待同步。`:"",
        result.uncertain?`${result.uncertain} 条结果待确认，${result.notAttempted} 条尚未处理；重新检查即可继续。`:"",
      ].filter(Boolean).join(""));
    }catch{setMessage("清理未能确认。重新检查可以查看剩余条目。");}
    finally{setReview(null);setBusy(false);}
  };
  return <div className="v3-settings-link-list">
    <button type="button" disabled={disabled||busy} onClick={()=>void scan()}>检查历史导入说明</button>
    {review&&<>
      <p role="status">{review.approvals.length? `找到 ${review.approvals.length} 条可清除的系统导入说明，个人备注及其他内容保持原样。`:"没有发现可清除的导入说明。"}
        {!!review.skipped&&` 有 ${review.skipped} 条仍有跨端差异，暂不处理。`}</p>
      {!!review.approvals.length&&<button type="button" disabled={disabled||busy} onClick={()=>void apply()}>清除这 {review.approvals.length} 条导入说明</button>}
    </>}
    {message&&<p role="status">{message}</p>}
  </div>;
}
