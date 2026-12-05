/** R210: Borrowers > AI settings. The rows come from the local read BORROWER_AI_SETTINGS_PATH (offline-dataset.ts: the
 * Borrowers list rows, same groups and order, joined with their borrower records). This module holds the pure parts: the
 * groups, the local filter, the saved changes that lock and overlay a row, and the one-flag borrower.update command. */
export type AiFlag='aiCollectionEnabled'|'aiMessagesEnabled';
export const AI_FLAGS:readonly AiFlag[]=['aiCollectionEnabled','aiMessagesEnabled'];
/** The eleven fields every borrower command carries (pwa_submit_operation_v2 and canonicalBorrowerFields). */
export const BORROWER_CORE_FIELDS=['name','description','communicationName','instagramUsername','city','workingLocation','address','hidden','referrerId','preferredReceivingAccountId','note'] as const;
export type AiSettingsRow={id:string;name:string|null;hasActiveLoan:boolean|null;record:any|null};
export type AiGroup={key:'active'|'inactive'|'unknown';rows:AiSettingsRow[]};
/** Active, Inactive, status unavailable, in that order (the rows are already in the list order); empty groups are left out. */
export function aiSettingsGroups(rows:AiSettingsRow[]):AiGroup[]{
 const groups:AiGroup[]=[{key:'active',rows:[]},{key:'inactive',rows:[]},{key:'unknown',rows:[]}];
 for(const row of rows)groups[row.hasActiveLoan===true?0:row.hasActiveLoan===false?1:2].rows.push(row);
 return groups.filter(group=>group.rows.length>0);
}
/** AIM-03: every typed word appears in the name (Thai - English), the record's name or description, or the Instagram username. */
export function filterAiSettingsRows(rows:AiSettingsRow[],query:string):AiSettingsRow[]{
 const words=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);if(!words.length)return rows;
 return rows.filter(row=>{const text=[row.name,row.record?.name,row.record?.description,row.record?.instagramUsername].map(value=>String(value??'')).join(' ').toLocaleLowerCase();return words.every(word=>text.includes(word))});
}
/** A saved (not yet synced) borrower change, as the offline repository lists it. */
export type SavedRow={key:string;savedAt:number;value:any;sync?:{state?:string;attempted?:boolean;code?:string;outcome?:any}};
export type PendingState={requestId:string;state:'queued'|'unknown'|'blocked';code?:string;outcome?:any;operation:string;fromPage:boolean;flags:Partial<Record<AiFlag,boolean>>};
/** D4: every saved borrower change per borrower (oldest first). Any of them locks the row; the flags of the ones not blocked
 * overlay what the row shows (own-write-apply does not patch borrower records). A change sent at least once, not settled and
 * not being sent now is an unknown outcome (checked before anything else is sent for that borrower). */
export function pendingByBorrower(rows:SavedRow[]|undefined):Map<string,PendingState[]>{
 const result=new Map<string,PendingState[]>();
 for(const row of [...(rows??[])].sort((a,b)=>a.savedAt-b.savedAt||a.key.localeCompare(b.key))){
  const command=row.value?.command;if(row.value?.domain!=='borrower'||typeof command?.targetId!=='string')continue;
  const flags:Partial<Record<AiFlag,boolean>>={};for(const flag of AI_FLAGS)if(typeof command.inputs?.[flag]==='boolean')flags[flag]=command.inputs[flag];
  const state=row.sync?.state==='blocked'?'blocked':row.sync?.state==='syncing'||row.sync?.attempted===false?'queued':'unknown';
  const entry:PendingState={requestId:String(command.requestId??row.key.replace(/^pending:/,'')),state,operation:String(command.operation??''),fromPage:row.value?.aiSettings===true,flags,...(row.sync?.code?{code:row.sync.code}:{}),...(row.sync?.outcome?{outcome:row.sync.outcome}:{})};
  result.set(command.targetId,[...(result.get(command.targetId)??[]),entry]);
 }
 return result;
}
/** The flag a row shows: the latest saved change that carries it and is not blocked, else the record (absent: undefined). */
export function shownFlag(record:any,pending:PendingState[]|undefined,flag:AiFlag):boolean|undefined{
 for(const entry of [...(pending??[])].reverse())if(entry.state!=='blocked'&&typeof entry.flags[flag]==='boolean')return entry.flags[flag];
 return record&&Object.hasOwn(record,flag)?record[flag]===true:undefined;
}
/** D4 (the CollectionNote precedent): borrower.update with the eleven fields of the record as read, only the changed flag,
 * and the record's version; the other optional inputs are left out, so the server keeps their stored values. */
export function aiFlagCommand(record:any,flag:AiFlag,value:boolean,requestId:string){
 if(!record||typeof record.id!=='string'||!/^[a-f0-9]{64}$/.test(record.version??'')||!Object.hasOwn(record,flag))throw Error('Record unavailable');
 return {requestId,operation:'borrower.update',targetId:record.id,expectedVersion:record.version,predecessorRequestId:null,inputs:{...Object.fromEntries(BORROWER_CORE_FIELDS.map(key=>[key,record[key]??null])),[flag]:value},receiptId:null};
}
/** AIM-15: a rejection that means the record changed elsewhere. */
export const conflictCode=(code:unknown)=>code==='source_conflict'||code==='record_conflict';
