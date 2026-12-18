import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import ts from "typescript";
const workspace=await readFile(new URL("../src/ui/real/V3RealWorkspace.tsx",import.meta.url),"utf8");
const migration=await readFile(new URL("../src/ui/system/V3MigrationPanel.tsx",import.meta.url),"utf8");
const result=ts.transpileModule(workspace,{compilerOptions:{
  jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,
},reportDiagnostics:true});
assert.equal((result.diagnostics||[]).filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,
  "V3 real archive JSX must compile");

// One real archive owns its poster, timeline and index views. The old nested
// V2 ArchivePage no longer creates a second visually inconsistent archive.
assert.match(workspace,/type Page = "档案" \| "统计" \| "城市" \| "数据"/);
assert.match(workspace,/navigation: Array<Exclude<Page,"数据">> = \["档案", "统计", "城市"\]/);
assert.doesNotMatch(workspace,/page==="完整档案"|fullLayout/);
assert.match(workspace,/<V3ArchiveCollections\b[^>]*\bmode=/);
assert.doesNotMatch(workspace,/<ArchivePage records=/);
assert.match(workspace,/canEditLegacyAccount/);
assert.match(workspace,/await requireAuthorizedWriter\(editing.scope\)/);
assert.doesNotMatch(workspace,/<V3FeaturedHero|精选现场/);
for(const pattern of [
  /<PosterCard key=\{record.id\}/,
  /mode==="时间线"/,
  /mode==="海报"/,
  /<RecordIndexCard key=\{record.id\}/,
  /onDuplicate=\{canEdit\?requestDuplicate:undefined\}/,
  /onTrash=\{canEdit\?setDeleteCandidate:undefined\}/,
  /duplicateRecordForNextShow\(record\)/,
  /page==="数据" && <div[^>]+aria-label="数据与设置"/,
  /className="v3-real-more-tools"/,
  /showLegacyDiagnostics&&<div className="v3-advanced-body">/,
  /className="v3-real-poster-edit v3-more-trigger"/,
  /onOpenMenu\(record,\{x:r\.right,y:r\.bottom\+6\}\)/,
  /document\.addEventListener\("contextmenu",onContextMenu\)/,
  /className="v3-record-context-menu"/,
  /startEdit\(r\);/,
  /access.mode==="account"\s*&&\s*validScope\s*&&/,
  /personalConnected=\{hasPersonalCloudConnection\(readSettings\(\)\)\}/,
  /const result=await scoped\.runtime\.synchronize\(/,
  /new IndexedDbRecordRepository\(actualScope\)/,
  /saveRecordDraft\(/,
  /<ImportDrawer/,
  /onSave=\{saveImportedRecord\}/,
  /saveImportedRecord=async\(record:EventRecord\)/,
  /V3_IMPORT_RECORD_ID_CONFLICT/,
  /批量导入/,
  /exportVerifiedLocalBackup\(/,
  /createPortableBackup\(original/,
  /verifyPortableBackupDocument\(archive\)/,
  /V3_BACKUP_LOCAL_CHANGED/,
  /导出可恢复本机备份/,
  /deleteCandidate[\s\S]*<ConfirmDialog/,
]) assert.match(workspace,pattern);

for(const pattern of [
  /const result=await operation\(settings,check,progress=>/,
  /completeBackupInventory\(original, remoteBefore\)/,
  /verifyPortableBackupDocument\(backup\)/,
  /importSecureArchiveMirror\(parsed\)/,
]) assert.match(migration,pattern);
assert.doesNotMatch(workspace,/replaceAllRecords|\.permanentlyDeleteRecord\(|\.remove\(/,
  "A V3 view must never bypass atomic editing or delete source media");
console.log("V3 consolidated archive passed: one archive, curated posters, improved browse modes, and account-fenced atomic editing.");
