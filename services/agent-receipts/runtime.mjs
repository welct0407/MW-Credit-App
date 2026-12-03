import {OAuth2Client} from 'google-auth-library';
import {agentCloseIdentity,agentIdentity,canonicalAgentClose,canonicalAgentCommand,canonicalGroupChatRefresh,canonicalGroupChatSummary,canonicalReviewItems,canonicalReviewOutcome} from './contract.mjs';
import {readLoanCloseQuote} from '../payment-command/store.mjs';
import {validBorrowerId} from '../business/borrowers.mjs';
import {PROJECT_ID as project,runUrl} from '../lib/identity.mjs';
import {UUID_V4} from '../lib/ids.mjs';
import {statementTimeoutSql,lockTimeoutSql} from '../lib/budget.mjs';
const uuid=UUID_V4.source.slice(1,-1);
const receiptRoute=new RegExp(`^/internal/agent/receipt-payments(?:/(${uuid}))?$`);
// R128: the Instagram-approved Loan Close (reviewed mode only): its quote, the close command and its status.
const closeRoute=new RegExp(`^/internal/agent/loan-closes(?:/(${uuid}))?$`),quoteRoute=/^\/internal\/agent\/loan-closes\/quote\/([^/?#]+)$/;
// R146: the agent's group chat summary (display only): POST {command}, no actor Partner, no after-commit effect.
const summaryRoute='/internal/agent/group-chat-summaries';
// R165: the PWA's refresh requests (V150): GET the open ones, POST one outcome {command}. No actor Partner, no wake.
const refreshRoute='/internal/agent/group-chat-refreshes';
// Open requests the agent serves: younger than 10 minutes (an older one is replaced by the next tap), oldest first, 20 at most.
export const groupChatRefreshesSql=`SELECT r.borrower_id AS "borrowerId",r.request_id::text AS "requestId",to_char(r.requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "requestedAt"
 FROM public.pwa_group_chat_refresh_requests r WHERE r.completed_at IS NULL AND r.requested_at>clock_timestamp()-interval '10 minutes' ORDER BY r.requested_at,r.borrower_id COLLATE "C" LIMIT 20`;
// R202: the Review page (V158). POST the agent's open review items; GET the Reviewers' waiting app answers and the stored
// items' digests; POST one answer's outcome. No actor Partner. All three answer 404 while REVIEW_APP_ENABLED is off.
const reviewItemsRoute='/internal/agent/review-items',reviewDecisionsRoute='/internal/agent/review-decisions';
const fail=()=>{throw Error('invalid_agent_receipt_configuration');};
export function loadAgentReceiptPolicy(env,environment){
 if(env.AGENT_RECEIPT_API_ENABLED===undefined||env.AGENT_RECEIPT_API_ENABLED==='false')return null;
 if(env.AGENT_RECEIPT_API_ENABLED!=='true'||!['dev','prod'].includes(environment))fail();
 let p;try{p=JSON.parse(env.AGENT_RECEIPT_POLICY_JSON);}catch{fail();}
 if(!p||Object.keys(p).sort().join(',')!==['environment','audience','callerEmail','callerSubject','automaticPartnerId','reviewerPartnerIds','evidenceSha256'].sort().join(',')||p.environment!==environment
  ||p.audience!==runUrl(`mw-credit-app-command-${environment}`)
  ||typeof p.callerEmail!=='string'||!new RegExp(`^[a-z][a-z0-9-]{4,28}[a-z0-9]@${project}\\.iam\\.gserviceaccount\\.com$`).test(p.callerEmail)
  ||environment==='dev'&&p.callerEmail===`mw-integration-agent@${project}.iam.gserviceaccount.com`
  ||typeof p.callerSubject!=='string'||!/^\d{1,128}$/.test(p.callerSubject)||typeof p.automaticPartnerId!=='string'||!p.automaticPartnerId||p.automaticPartnerId.length>256
  ||!Array.isArray(p.reviewerPartnerIds)||p.reviewerPartnerIds.length>100||p.reviewerPartnerIds.some(v=>typeof v!=='string'||!v||v.length>256)||new Set(p.reviewerPartnerIds).size!==p.reviewerPartnerIds.length
  ||!/^[a-f0-9]{64}$/.test(p.evidenceSha256)||!new RegExp(`^projects/${project}/secrets/mw-credit-app-${environment}-agent-receipt-policy/versions/[1-9][0-9]*$`).test(env.AGENT_RECEIPT_POLICY_SECRET_VERSION??''))fail();
 return Object.freeze(p);
}

/** The route a machine request names: {kind: receipt|close|quote|summary|refreshes|refresh|review_items|review_decisions|review_outcome, id} or null (unknown path or method). */
function route(req){
 const url=req.url??'',receipt=receiptRoute.exec(url),quote=quoteRoute.exec(url),close=closeRoute.exec(url);
 if(url===summaryRoute)return req.method==='POST'?{kind:'summary',id:null}:null;
 if(url===refreshRoute)return req.method==='GET'?{kind:'refreshes',id:null}:req.method==='POST'?{kind:'refresh',id:null}:null;
 if(url===reviewItemsRoute)return req.method==='POST'?{kind:'review_items',id:null}:null;
 if(url===reviewDecisionsRoute)return req.method==='GET'?{kind:'review_decisions',id:null}:req.method==='POST'?{kind:'review_outcome',id:null}:null;
 if(receipt)return req.method===(receipt[1]?'GET':'POST')?{kind:'receipt',id:receipt[1]??null}:null;
 if(quote){if(req.method!=='GET')return null;let loanId;try{loanId=decodeURIComponent(quote[1]);}catch{return null;}return validBorrowerId(loanId)?{kind:'quote',id:loanId}:null;}
 if(close)return req.method===(close[1]?'GET':'POST')?{kind:'close',id:close[1]??null}:null;
 return null;
}

/** Exact machine-only routes are evaluated before human Origin/Firebase middleware. */
export function createAgentReceiptHandler({next,policy,pool,guardConnection,afterCommit,verifyOidc,reviewApp=false,now=Date.now}){
 const oidc=verifyOidc?null:new OAuth2Client();
 const verify=verifyOidc??(async(token,audience)=>(await oidc.verifyIdToken({idToken:token,audience})).getPayload());
 const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
 return async(req,res)=>{
  if(!req.url?.startsWith('/internal/agent/'))return next(req,res);
  const target=route(req);
  if(!policy||!target||(target.kind.startsWith('review_')&&reviewApp!==true))return send(res,404,{error:'not_found'});
  const received=now();let claims;
  try{
   const token=/^Bearer ([^\s]+)$/.exec(req.headers.authorization??'');if(!token)throw Error();
   claims=await verify(token[1],policy.audience);
   if(!claims||claims.aud!==policy.audience||!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.email!==policy.callerEmail||claims.sub!==policy.callerSubject||claims.email_verified!==true||!Number.isFinite(claims.exp)||claims.exp*1000<=now()||!Number.isFinite(claims.iat)||claims.iat*1000>now()+60000)throw Error();
  }catch{return send(res,401,{error:'unauthorized'});}
  if(target.kind==='refreshes'){
   // R165: the open refresh requests, read only. A database before V150 answers 503 (the agent then serves none).
   let client,requests;
   try{
    client=await pool.connect();await client.query('BEGIN READ ONLY');await guardConnection(client);
    await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
    requests=(await client.query(groupChatRefreshesSql)).rows.filter(row=>validBorrowerId(row.borrowerId)&&typeof row.requestId==='string'&&typeof row.requestedAt==='string')
     .map(row=>({borrowerId:row.borrowerId,requestId:row.requestId,requestedAt:row.requestedAt}));
    await client.query('COMMIT');
   }catch{try{await client?.query('ROLLBACK');}catch{}return send(res,503,{error:'refresh_unavailable'});}
   finally{try{client?.release();}catch{}}
   return send(res,200,{environment:policy.environment,requests});
  }
  if(target.kind==='refresh'){
   // R165: body exactly {command}, at most 4,096 bytes, for this policy's environment. 22023 is a refused command (400).
   let canonical;
   try{const chunks=[];let length=0;for await(const chunk of req){const bytes=Buffer.from(chunk);length+=bytes.length;if(length>4096)throw Error();chunks.push(bytes);}
    const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).join(',')!=='command')throw Error();
    canonical=canonicalGroupChatRefresh(body.command);if(canonical.environment!==policy.environment)throw Error();
   }catch{return send(res,400,{error:'invalid_refresh_command'});}
   let client,kind,commitStarted=false,quarantine=false;
   try{
    client=await pool.connect();await client.query('BEGIN');await guardConnection(client);
    await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
    kind=(await client.query('SELECT public.pwa_complete_group_chat_refresh_v1($1) value',[JSON.stringify({command:canonical})])).rows[0].value?.kind;
    if(!['completed','replayed','unknown_request'].includes(kind))throw Error('invalid_refresh_result');
    commitStarted=true;await client.query('COMMIT');
   }catch(error){quarantine=commitStarted;try{await client?.query('ROLLBACK');}catch{quarantine=true;}
    if(!commitStarted&&error?.code==='22023')return send(res,400,{error:'invalid_refresh_command'});
    return send(res,503,{error:commitStarted?'refresh_outcome_unknown':'refresh_unavailable'});
   }finally{try{client?.release(quarantine);}catch{}}
   return send(res,200,{kind});
  }
  if(target.kind==='review_decisions'){
   // R202: the waiting app answers and the stored items' digests, read only.
   let client,value;
   try{
    client=await pool.connect();await client.query('BEGIN READ ONLY');await guardConnection(client);
    await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
    value=(await client.query('SELECT public.pwa_waiting_review_decisions_v1() value')).rows[0].value;
    if(!Array.isArray(value?.decisions)||!Array.isArray(value.known))throw Error('invalid_review_result');
    await client.query('COMMIT');
   }catch{try{await client?.query('ROLLBACK');}catch{}return send(res,503,{error:'review_unavailable'});}
   finally{try{client?.release();}catch{}}
   return send(res,200,{environment:policy.environment,decisions:value.decisions,known:value.known});
  }
  if(target.kind==='review_items'||target.kind==='review_outcome'){
   // R202: body exactly {command} for this policy's environment: at most 262,144 bytes of items, 4,096 of an outcome.
   // The SQL command carries no environment. 22023 is a refused command (400).
   const items=target.kind==='review_items';let canonical;
   try{const chunks=[];let length=0;for await(const chunk of req){const bytes=Buffer.from(chunk);length+=bytes.length;if(length>(items?262144:4096))throw Error();chunks.push(bytes);}
    const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).join(',')!=='command')throw Error();
    canonical=items?canonicalReviewItems(body.command):canonicalReviewOutcome(body.command);if(canonical.environment!==policy.environment)throw Error();
   }catch{return send(res,400,{error:'invalid_request'});}
   let client,value,commitStarted=false,quarantine=false;
   const count=number=>Number.isSafeInteger(number)&&number>=0;
   try{
    client=await pool.connect();await client.query('BEGIN');await guardConnection(client);
    await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
    value=(await client.query(`SELECT public.${items?'pwa_put_review_items_v1':'pwa_complete_review_decision_v1'}($1) value`,[JSON.stringify({command:canonical.command})])).rows[0].value;
    if(items?!['stored','unchanged','ignored','closed','notified'].every(key=>count(value?.[key])):!(value?.status==='unknown'||value?.status==='completed'&&typeof value.outcome==='string'))throw Error('invalid_review_result');
    commitStarted=true;await client.query('COMMIT');
   }catch(error){quarantine=commitStarted;try{await client?.query('ROLLBACK');}catch{quarantine=true;}
    if(!commitStarted&&error?.code==='22023')return send(res,400,{error:'invalid_request'});
    return send(res,503,{error:commitStarted?'review_outcome_unknown':'review_unavailable'});
   }finally{try{client?.release(quarantine);}catch{}}
   if(!items)return send(res,200,value.status==='completed'?{status:'completed',outcome:value.outcome,...(value.replayed===true?{replayed:true}:{})}:{status:'unknown'});
   if(value.notified>0){
    // A new item's push: the same bounded wake as a posted receipt payment.
    const raw=req.headers['x-mw-wake-deadline'];const deadline=typeof raw==='string'&&/^\d{13}$/.test(raw)?Math.min(received+14000,Number(raw)-1000):received;
    try{await afterCommit?.({deadline});}catch{ /* Commit is already acknowledged. */ }
   }
   return send(res,200,{stored:value.stored,unchanged:value.unchanged,ignored:value.ignored,closed:value.closed,notified:value.notified});
  }
  if(target.kind==='summary'){
   // R146: body exactly {command}, at most 16,384 bytes, for this policy's environment. pwa_put_group_chat_summary_v1 (V146)
   // runs with the command service's own rights. 22023 is a refused command (400), P0002 an unknown borrower (422).
   let canonical;
   try{const chunks=[];let length=0;for await(const chunk of req){const bytes=Buffer.from(chunk);length+=bytes.length;if(length>16384)throw Error();chunks.push(bytes);}
    const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).join(',')!=='command')throw Error();
    canonical=canonicalGroupChatSummary(body.command);if(canonical.environment!==policy.environment)throw Error();
   }catch{return send(res,400,{error:'invalid_summary_command'});}
   let client,kind,commitStarted=false,quarantine=false;
   try{
    client=await pool.connect();await client.query('BEGIN');await guardConnection(client);
    await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
    kind=(await client.query('SELECT public.pwa_put_group_chat_summary_v1($1) value',[JSON.stringify({command:canonical})])).rows[0].value?.kind;
    if(!['stored','unchanged','superseded','cleared'].includes(kind))throw Error('invalid_summary_result');
    commitStarted=true;await client.query('COMMIT');
   }catch(error){quarantine=commitStarted;try{await client?.query('ROLLBACK');}catch{quarantine=true;}
    if(!commitStarted&&error?.code==='22023')return send(res,400,{error:'invalid_summary_command'});
    if(!commitStarted&&error?.code==='P0002'&&error.message==='unknown_borrower')return send(res,422,{error:'unknown_borrower'});
    return send(res,503,{error:commitStarted?'summary_outcome_unknown':'summary_unavailable'});
   }finally{try{client?.release(quarantine);}catch{}}
   return send(res,200,{kind});
  }
  const write=target.kind!=='quote'&&!target.id,close=target.kind==='close',invalid=close?'invalid_close_command':'invalid_receipt_command';
  let input,command;
  if(write){
   try{const chunks=[];let length=0;for await(const chunk of req){const bytes=Buffer.from(chunk);length+=bytes.length;if(length>(close?16384:65536))throw Error();/* R112: 65536 for schemaVersion 9; SQL keeps 7 and 8 at 16384. */chunks.push(bytes);}
    input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));if(!input||Object.keys(input).sort().join(',')!=='actorPartnerId,command')throw Error();
    if(close){
     // R128: reviewed mode only, so the actor is one of the policy's Reviewers.
     command=canonicalAgentClose(input.command);if(command.environment!==policy.environment||!policy.reviewerPartnerIds.includes(input.actorPartnerId))throw Error();
    }else{
     command=canonicalAgentCommand(input.command);if(command.environment!==policy.environment||(command.mode==='automatic'?input.actorPartnerId!==policy.automaticPartnerId:!policy.reviewerPartnerIds.includes(input.actorPartnerId)))throw Error();
    }
   }catch{return send(res,400,{error:invalid});}
  }
  let client,value,status=200,commitStarted=false,quarantine=false;
  try{
   client=await pool.connect();await client.query(target.kind==='quote'?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':write?'BEGIN':'BEGIN READ ONLY');await guardConnection(client);
   await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
   if(target.kind==='quote'){const quote=await readLoanCloseQuote(client,target.id);if(quote.ok)value=quote.value;else{status=quote.status;value={error:quote.code};}}
   else if(close&&target.id)value=(await client.query('SELECT public.pwa_operation_status_v2($1::uuid,$2,$3) value',[target.id,'https://accounts.google.com',claims.sub])).rows[0].value;
   else if(target.id)value=(await client.query('SELECT public.pwa_agent_receipt_status_v1($1::uuid,$2,$3) value',[target.id,'https://accounts.google.com',claims.sub])).rows[0].value;
   else{
    const rows=(await client.query('SELECT "Row ID" id,lower(btrim("Login Email")) email,"AI Reviewer" reviewer,"IG Integration Enabled" enabled,(SELECT count(*) FROM public."Partners" q WHERE lower(btrim(q."Login Email"))=lower(btrim(p."Login Email"))) matches FROM public."Partners" p WHERE "Row ID"=$1',[input.actorPartnerId])).rows;
    const actor=rows[0];if(rows.length!==1||!actor.email||Number(actor.matches)!==1||(close||!('operation' in command)&&command.mode==='reviewed')&&(!actor.reviewer||!actor.enabled)){throw Object.assign(Error('actor_denied'),{code:'42501'});}
    const who={issuer:'https://accounts.google.com',subject:claims.sub,partnerId:actor.id,loginEmail:actor.email};
    // R128: the close is the PWA's contract-2 loan.close under the agent's actor; pwa_apply_loan_close_v2 checks it.
    value=close?(await client.query('SELECT public.pwa_submit_operation_v2($1) value',[agentCloseIdentity(input.command,who).canonicalJson])).rows[0].value
     :(await client.query('SELECT public.pwa_submit_agent_receipt_v1($1) value',[agentIdentity(command,who).canonicalJson])).rows[0].value;
   }
   commitStarted=true;await client.query('COMMIT');
  }catch(error){quarantine=commitStarted;try{await client?.query('ROLLBACK');}catch{quarantine=true;}
   const subject=close||target.kind==='quote'?'close':'receipt';
   return send(res,error.code==='42501'&&!commitStarted?403:503,{error:commitStarted&&target.kind!=='quote'?subject+'_outcome_unknown':subject+'_unavailable'});
  }finally{try{client?.release(quarantine);}catch{}}
  if(target.kind==='quote')return send(res,status,value);
  if(write&&value?.kind==='recorded'&&['posted','applied'].includes(value.originalOutcome?.status)){
   const raw=req.headers['x-mw-wake-deadline'];const deadline=typeof raw==='string'&&/^\d{13}$/.test(raw)?Math.min(received+14000,Number(raw)-1000):received;
   // R107: no response-close signal: a closed response must not cancel notify's pass; the ≤14 s deadline bounds the wake.
   try{await afterCommit?.({deadline});}catch{ /* Commit is already acknowledged. */ }
  }
  return send(res,value?.kind==='conflict'?409:value?.originalOutcome?.status==='rejected'?422:200,value);
 };
}
