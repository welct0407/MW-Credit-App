// R226 B11: Muse's handoff routes on the command service (machine only, no actor Partner). Off unless the configuration
// enables them (MUSE_HANDOFF_ENABLED, business-config.mjs): every /internal/muse/ path then answers 404. The caller is
// Muse's existing Google service account: a Google-signed ID token for the command service URL, with exactly the
// configured email and subject. Muse flags and uploads; it never links an account (pwa_ig_observe_v1, V170).
//  POST   /internal/muse/ig-accounts            body exactly {observations:[{igsid, username, groupUrl, observedAt}]}
//  PUT    /internal/muse/ig-accounts/{id}/photo raw JPEG or PNG (magic bytes), at most 512 KB, X-Content-SHA256
//  DELETE /internal/muse/ig-accounts/{id}/photo Muse learned the account has no photo any more
//  POST   /internal/muse/reports               R242: one job report, at most 16 KB, written to Cloud Monitoring (report.mjs)
// Each photo or observation call also runs one bounded photo cleanup pass (removing rows and photos not refreshed for 30
// days); a report uses no database. One log record per call: the request id, route, status and outcome (a report: also its
// job and result, and on a 503 a fixed reason: token, timeout, network or http_<status>); never the bytes, a username or a group.
import {randomUUID} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
import {validIgAccountId} from '../business/ig-accounts.mjs';
import {MUSE_REPORT_MAX_BYTES,createMuseReportWriter,readMuseReport} from './report.mjs';
import {IG_PHOTO_MAX_BYTES,IG_PHOTO_REFRESH_HOURS,photoType,sha256Hex,transaction} from '../business/ig-photos.mjs';

const OBSERVATIONS_MAX_BYTES=1048576;
const accountsRoute='/internal/muse/ig-accounts',reportsRoute='/internal/muse/reports',photoRoute=/^\/internal\/muse\/ig-accounts\/([A-Za-z0-9-]{1,64})\/photo$/;
const TABLE='public.borrower_ig_accounts';
const count=value=>Number.isSafeInteger(value)&&value>=0;

function route(req){
 const url=req.url??'';
 if(url===accountsRoute)return req.method==='POST'?{kind:'observations'}:null;
 if(url===reportsRoute)return req.method==='POST'?{kind:'report'}:null;
 const photo=photoRoute.exec(url);
 if(photo&&validIgAccountId(photo[1]))return req.method==='PUT'?{kind:'photo_put',id:photo[1]}:req.method==='DELETE'?{kind:'photo_delete',id:photo[1]}:null;
 return null;
}
async function readJson(req,limit){
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??''))throw Error();
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBody(req,limit)));
}
async function readBody(req,limit){
 const declared=req.headers['content-length'];
 if(declared!==undefined&&(!/^[0-9]{1,9}$/.test(declared)||Number(declared)>limit))throw Object.assign(Error(),{tooLarge:true});
 const chunks=[];let length=0;
 for await(const chunk of req){const bytes=Buffer.from(chunk);length+=bytes.length;if(length>limit)throw Object.assign(Error(),{tooLarge:true});chunks.push(bytes);}
 return Buffer.concat(chunks);
}

/** @param {{next:Function,policy:null|{environment:string,audience:string,callerEmail:string,callerSubject:string},pool?:any,guardConnection?:Function,photos?:any,cleanup?:Function,verifyOidc?:Function,writeReport?:Function,completionLogger?:Function,now?:()=>number}} options */
export function createMuseHandoffHandler({next,policy,pool,guardConnection,photos,cleanup,verifyOidc,writeReport,completionLogger=()=>{},now=Date.now}){
 if(policy&&(!pool||typeof guardConnection!=='function'||!photos))throw Error('Invalid Muse handoff configuration');
 const oidc=policy&&!verifyOidc?new OAuth2Client():null;
 const verify=verifyOidc??(async(token,audience)=>(await oidc.verifyIdToken({idToken:token,audience})).getPayload());
 const report=writeReport??(policy?createMuseReportWriter({environment:policy.environment}):null);
 return async(req,res)=>{
  if(!req.url?.startsWith('/internal/muse/'))return next(req,res);
  const requestId=randomUUID(),started=now(),target=policy?route(req):null;let outcome='refused',reported={};
  res.setHeader?.('X-Request-ID',requestId);
  const send=(status,body)=>{
   res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));
   try{completionLogger({event:'muse_request',requestId,route:target?.kind??'unknown',method:['POST','PUT','DELETE','GET'].includes(req.method)?req.method:'OTHER',status,outcome,...reported,durationMs:Math.max(0,now()-started)});}catch{/* Telemetry never alters the answer. */}
  };
  if(!target)return send(404,{error:'not_found'});
  try{
   const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization??'');if(!token)throw Error();
   const claims=await verify(token[1],policy.audience),at=now();
   if(!claims||claims.aud!==policy.audience||!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.email!==policy.callerEmail||claims.sub!==policy.callerSubject||claims.email_verified!==true
    ||!Number.isFinite(claims.exp)||claims.exp*1000<=at||!Number.isFinite(claims.iat)||claims.iat*1000>at+60000)throw Error();
  }catch{outcome='unauthorized';return send(401,{error:'unauthorized'});}
  const sweep=async()=>{try{await cleanup?.({deadline:now()+2500});}catch{/* The next call retries. */}};
  if(target.kind==='report'){
   let value;
   try{value=readMuseReport(await readJson(req,MUSE_REPORT_MAX_BYTES),now());}
   catch(error){outcome='invalid';return send(error?.tooLarge?413:400,{error:error?.tooLarge?'body_too_large':'invalid_request'});}
   reported={job:value.job,result:value.result};
   try{outcome=await report(value);}catch(error){outcome='unavailable';reported={...reported,reason:error?.reason??'network'};return send(503,{error:'muse_unavailable'});}
   return send(200,{status:outcome});
  }
  if(target.kind==='observations'){
   let observations;
   try{
    const body=await readJson(req,OBSERVATIONS_MAX_BYTES);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).join(',')!=='observations'||!Array.isArray(body.observations)||body.observations.length>500)throw Error();
    observations=body.observations;
   }catch(error){outcome='invalid';return send(error?.tooLarge?413:400,{error:error?.tooLarge?'body_too_large':'invalid_request'});}
   let value;
   try{
    value=await transaction(pool,guardConnection,async client=>(await client.query('SELECT public.pwa_ig_observe_v1($1::jsonb) AS value',[JSON.stringify(observations)])).rows[0]?.value);
    if(!['updated','flagged','unchanged','skipped'].every(key=>count(value?.[key])))throw Error('invalid_observe_result');
   }catch(error){
    if(error?.code==='22023'){outcome='invalid';return send(400,{error:'invalid_request'});}
    outcome='unavailable';return send(503,{error:'muse_unavailable'});
   }
   await sweep();outcome='observed';
   return send(200,{updated:value.updated,flagged:value.flagged,unchanged:value.unchanged,skipped:value.skipped});
  }
  if(target.kind==='photo_put'){
   let bytes,type,sha;
   try{
    const declared=req.headers['x-content-sha256'];
    if(typeof declared!=='string'||!/^[0-9a-f]{64}$/.test(declared)||req.headers['content-encoding']&&req.headers['content-encoding']!=='identity')throw Error();
    if(!['image/jpeg','image/png','application/octet-stream'].includes(String(req.headers['content-type']??'').toLowerCase()))throw Object.assign(Error(),{unsupported:true});
    bytes=await readBody(req,IG_PHOTO_MAX_BYTES);type=photoType(bytes);
    if(!type)throw Object.assign(Error(),{unsupported:true});
    const header=String(req.headers['content-type']).toLowerCase();if(header!=='application/octet-stream'&&header!==type)throw Object.assign(Error(),{unsupported:true});
    sha=sha256Hex(bytes);if(sha!==declared)throw Object.assign(Error(),{mismatch:true});
   }catch(error){
    outcome='invalid';
    return error?.tooLarge?send(413,{error:'body_too_large'}):error?.unsupported?send(415,{error:'unsupported_photo'}):error?.mismatch?send(400,{error:'hash_mismatch'}):send(400,{error:'invalid_request'});
   }
   let status;
   try{
    status=await transaction(pool,guardConnection,async client=>{
     const row=(await client.query(`SELECT t.state,t.photo_sha256 AS sha,t.photo_fetched_at>clock_timestamp()-interval '${IG_PHOTO_REFRESH_HOURS} hours' AS recent FROM ${TABLE} t WHERE t.id=$1 FOR UPDATE`,[target.id])).rows[0];
     if(!row)return 'unknown_account';
     if(row.state!=='linked')return 'not_linked';
     if(row.sha===sha&&row.recent===true)return 'unchanged';
     // The object is written while the row is locked, then the row; a failed commit leaves the old digest, which the
     // avatar read checks against the bytes (a mismatch answers 404, initials) until the next upload.
     await photos.put(target.id,bytes,type);
     await client.query(`UPDATE ${TABLE} SET photo_sha256=$2,photo_content_type=$3,photo_bytes=$4,photo_fetched_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 AND state='linked'`,[target.id,sha,type,bytes.length]);
     return row.sha===sha?'refreshed':'stored';
    });
   }catch{outcome='unavailable';return send(503,{error:'muse_unavailable'});}
   if(status==='unknown_account'){outcome=status;return send(404,{error:'unknown_account'});}
   if(status==='not_linked'){outcome=status;return send(409,{error:'not_linked'});}
   await sweep();outcome=status;
   return send(200,{status});
  }
  // photo_delete
  let status;
  try{
   status=await transaction(pool,guardConnection,async client=>{
    const row=(await client.query(`SELECT t.state,t.photo_sha256 AS sha FROM ${TABLE} t WHERE t.id=$1 FOR UPDATE`,[target.id])).rows[0];
    if(!row)return 'unknown_account';
    if(!row.sha)return 'absent';
    await photos.delete(target.id);
    if(row.state==='removing')await client.query(`DELETE FROM ${TABLE} WHERE id=$1 AND state='removing'`,[target.id]);
    else await client.query(`UPDATE ${TABLE} SET photo_sha256=NULL,photo_content_type=NULL,photo_bytes=NULL,photo_fetched_at=NULL,updated_at=clock_timestamp() WHERE id=$1`,[target.id]);
    return 'deleted';
   });
  }catch{outcome='unavailable';return send(503,{error:'muse_unavailable'});}
  if(status==='unknown_account'){outcome=status;return send(404,{error:'unknown_account'});}
  await sweep();outcome=status;
  return send(200,{status});
 };
}
