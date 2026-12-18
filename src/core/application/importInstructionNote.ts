const historicalImportInstructions=new Set([
  "音乐节记录按每日独立保存，支持多艺人阵容和现场照片墙。",
  "由手机截图批量导入；可继续补充票根原图、座位图和现场精选照片。",
]);

export function isHistoricalImportInstruction(note:string|undefined):boolean{
  return note!==undefined&&historicalImportInstructions.has(note.trim());
}
