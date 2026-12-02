import {createHash} from 'node:crypto';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hashPattern=/^[a-f0-9]{64}$/;
/** Read timestamps are envelope metadata, not changed business content. businessDate (R078 `dates`, a client
 * that hydrates it): a businessDate field equal to the envelope's is envelope metadata too (records details
 * carry the read stamp), so a row's hash survives a day change; any other value stays in the hash. */
export function canonicalDeltaValue(value,{businessDate=null}={}){
 const visit=item=>{
  if(item instanceof Date)return item.toJSON();
  if(Array.isArray(item))return item.map(visit);
  if(item&&typeof item==='object')return Object.fromEntries(Object.keys(item).sort().map(key=>[key,key==='asOf'&&(typeof item[key]==='string'||item[key] instanceof Date)||businessDate!==null&&key==='businessDate'&&item[key]===businessDate?null:visit(item[key])]));
  return item;
 };
 return visit(value);
}
export const deltaValueHash=value=>digest(canonicalDeltaValue(value));
/** versions (R078): the response to a request without a cursor also carries every domain's
 * source version, so one check request can confirm the other domains unchanged.
 * since (R078 protocol v4): the change-log cursor {seq,xmin,businessDate} the client's bundle was read at;
 * a server that can, answers with only the records changed since then (schemaVersion 4). After a business
 * date change (records, cash, management) it may answer with a day change instead (dayChange, schemaVersion 4).
 * dates (R078): the client hydrates businessDate like asOf (canonicalDeltaValue).
 * rowDeltas (R078 row deltas): the client applies collection and cash deltas (replaceWhere, scope).
 * inlineValues (R078): the client takes a delta's values inline (encodeDeltaChunk inline) and verifies each. */
const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
/** A change-log cursor: last seq seen, the snapshot's xmin (xid8) and the business date, all as text. */
export const validChangeCursor=value=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')==='businessDate,seq,xmin'&&typeof value.seq==='string'&&/^(0|[1-9]\d{0,18})$/.test(value.seq)&&typeof value.xmin==='string'&&/^(0|[1-9]\d{0,19})$/.test(value.xmin)&&typeof value.businessDate==='string'&&dayPattern.test(value.businessDate);
/** reconcile (R078): the client's digests of its stored bundle (services/lib/offline-dataset-digest.mjs). */
const validDigests=value=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')==='digest,keys'&&typeof value.digest==='string'&&hashPattern.test(value.digest)&&!!value.keys&&typeof value.keys==='object'&&!Array.isArray(value.keys)&&Object.keys(value.keys).length<=64&&Object.entries(value.keys).every(([key,hash])=>/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key)&&typeof hash==='string'&&hashPattern.test(hash));
export function readDeltaRequest(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['cursor','need','sourceVersion','acceptChanged','versions','since','reconcile','digests','dates','rowDeltas','inlineValues'].includes(key)))throw Error('invalid_request');
 const {cursor=null,need=[],sourceVersion=null,acceptChanged=false,versions=false,since=null,reconcile=false,digests=null,dates=false,rowDeltas=false,inlineValues=false}=input;
 if(cursor!==null&&(typeof cursor!=='string'||cursor.length>32768||!/^[A-Za-z0-9_-]+$/.test(cursor))||sourceVersion!==null&&(typeof sourceVersion!=='string'||!hashPattern.test(sourceVersion))||!Array.isArray(need)||need.length>2048||need.some(hash=>typeof hash!=='string'||!hashPattern.test(hash))||new Set(need).size!==need.length||typeof acceptChanged!=='boolean'||typeof versions!=='boolean'||since!==null&&!validChangeCursor(since)||typeof reconcile!=='boolean'||reconcile!==(digests!==null)||reconcile&&(cursor!==null||need.length>0||sourceVersion===null||!validDigests(digests))||typeof dates!=='boolean'||typeof rowDeltas!=='boolean'||typeof inlineValues!=='boolean')throw Error('invalid_request');
 return {cursor,need,sourceVersion,acceptChanged,versions,since,reconcile,digests,dates,rowDeltas,inlineValues};
}
/** No retained server snapshot: repeat the same deterministic provider page to
 * retrieve only the content hashes missing from the owner's durable cache. */
/** R078 inline values: a delta's referenced values travel with it (no need round trip) up to this many bytes and
 * INLINE_VALUE_COUNT values; a larger answer keeps the manifest + need path (a need request still lists at most 2048).
 * R196 (owner, 2 December 2026: keep saves on "changes only"): 8192 values (the cap of a targeted delta,
 * 4*MAX_CHUNK_VALUES, so every permitted delta fits by count) and 4 MB, from 2048 and 512 KB. Walk chunks travel inline
 * too; their pack budget (WALK_PACK in services/business/offline-dataset-chunks.mjs) sits below these caps. */
export const INLINE_VALUE_BYTES=4*1024*1024,INLINE_VALUE_COUNT=8192;
export function encodeDeltaChunk(chunk,need=[],{dates=false,inline=false}={}){
 const requested=new Set(need),values={},all=new Map(),options={businessDate:dates&&typeof chunk.businessDate==='string'?chunk.businessDate:null};
 const patches=chunk.patches.map(({value,...patch})=>{
  // upsert and replaceWhere (protocol v4) carry rows like append; remove carries one list of ids like replace.
  const refs=(patch.mode==='append'||patch.mode==='upsert'||patch.mode==='replaceWhere'?value:[value]).map(item=>{const canonical=canonicalDeltaValue(item,options),hash=digest(canonical);if(requested.has(hash))values[hash]=canonical;if(inline)all.set(hash,canonical);return hash});
  return {...patch,refs};
 });
 // inline (a manifest request of a client declaring inlineValues): every value, or none above the caps. The
 // manifest is the same either way, so a replay or a need request still matches it.
 if(inline&&!need.length&&all.size<=INLINE_VALUE_COUNT){const inlineValues=Object.fromEntries(all);if(Buffer.byteLength(JSON.stringify(inlineValues))<=INLINE_VALUE_BYTES)Object.assign(values,inlineValues)}
 return {...chunk,schemaVersion:3,patches,values};
}
export function wrapDeltaCursor(inner,sourceVersion){return Buffer.from(JSON.stringify({v:3,sourceVersion,inner})).toString('base64url')}
/** The traversal inside a wrapped cursor: the domain, or a day-change re-read ('records@day:2026-10-18'). */
export function deltaCursorTraversal(cursor){try{const value=JSON.parse(Buffer.from(cursor.inner,'base64url').toString());if(typeof value?.domain!=='string')throw Error();return value.domain}catch{throw Error('invalid_request')}}
export function readDeltaCursor(cursor){
 if(cursor===null)return null;
 try{if(typeof cursor!=='string'||cursor.length>32768||!/^[A-Za-z0-9_-]+$/.test(cursor))throw Error();const value=JSON.parse(Buffer.from(cursor,'base64url').toString());if(Object.keys(value).join(',')!=='v,sourceVersion,inner'||value.v!==3||typeof value.sourceVersion!=='string'||!hashPattern.test(value.sourceVersion)||typeof value.inner!=='string'||value.inner.length>16384||wrapDeltaCursor(value.inner,value.sourceVersion)!==cursor)throw Error();return value}catch{throw Error('invalid_request')}
}
