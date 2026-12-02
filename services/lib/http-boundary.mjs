import {randomUUID} from 'node:crypto';
import {gzip} from 'node:zlib';
/** R196 (owner, 2 December 2026): JSON answers of at least this many bytes are sent gzip-compressed to a client that accepts it. */
export const COMPRESS_MIN_BYTES=1024;
/** Whether Accept-Encoding lists gzip with a non-zero q (an absent header, `gzip;q=0` or another coding only: no). */
export function acceptsGzip(req){
  const header=req?.headers?.['accept-encoding'];
  if(typeof header!=='string')return false;
  return header.split(',').some(part=>{const [coding,...params]=part.split(';').map(value=>value.trim().toLowerCase());if(coding!=='gzip')return false;const q=params.find(value=>value.startsWith('q='));return q===undefined||Number(q.slice(2))>0});
}
/**
 * R196: ends a JSON response (the three JSON senders: command, read and notification handlers). `text` is the
 * serialized body, or undefined for none. A body of COMPRESS_MIN_BYTES or more is gzip-compressed (node:zlib, async,
 * default level) for a request that accepts gzip: Content-Encoding: gzip, the compressed Content-Length and
 * Vary: Origin, Accept-Encoding. Anything else is sent as before. Receipts, images and the chat event stream never come
 * here. A response closed while its body was being compressed is left alone (nothing is written after the close); a
 * compression error sends the body uncompressed.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {string} [text]
 * @returns {Promise<void>} settled once the body was handed to the response or dropped (callers need not wait).
 */
export function endJson(req,res,text){
  if(text===undefined||Buffer.byteLength(text)<COMPRESS_MIN_BYTES||!acceptsGzip(req)){res.end(text);return Promise.resolve();}
  return new Promise(resolve=>gzip(text,(error,body)=>{
    try{
      if(res.destroyed||res.writableEnded)return;
      if(error||res.headersSent){res.end(text);return;}
      res.setHeader('Content-Encoding','gzip');res.setHeader('Content-Length',String(body.length));res.setHeader('Vary','Origin, Accept-Encoding');
      res.end(body);
    }catch{/* A response that went away between the check and the write. */}finally{resolve();}
  }));
}
/** Seconds a browser may cache a granted CORS preflight (Access-Control-Max-Age). */
export const PREFLIGHT_MAX_AGE_SECONDS=7200;
/**
 * Shared browser HTTP boundary (APP-AUTH-03): request id, JSON/no-store/nosniff headers,
 * exact Origin allowlist with CORS echo, validated preflight and one completion log.
 * The caller decides the response; this only prepares and inspects the request.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * record({requestId,status}) builds the completion record when the response finishes (it keeps each handler's field order).
 * @param {{origins:readonly string[],methods:readonly string[],headers:readonly string[],logger?:(record:object)=>void,record?:(base:{requestId:string,status:number})=>object,contentType?:string}} options
 */
export function beginRequest(req,res,{origins,methods,headers,logger=()=>{},record=base=>base,contentType='application/json; charset=utf-8'}) {
  const requestId=randomUUID(),started=performance.now();
  res.once?.('finish',()=>{try{logger(record({requestId,status:res.statusCode}));}catch{/* Telemetry must never alter the response. */}});
  res.setHeader('X-Request-ID',requestId);
  res.setHeader('Content-Type',contentType);
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Vary','Origin');
  const origin=req.headers.origin,allowed=typeof origin==='string'&&origins.includes(origin);
  if(allowed){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Expose-Headers','X-Request-ID');}
  const allowedHeaders=headers.map(value=>value.toLowerCase());
  return {
    requestId,origin,allowed,
    /** An Origin header that is present but not exactly allowlisted. */
    originDenied:origin!==undefined&&!allowed,
    durationMs:()=>Math.max(0,Math.round(performance.now()-started)),
    /** True (and Allow-* headers set) only for an allowlisted Origin asking for a listed method and headers. */
    preflight(){
      const method=req.headers['access-control-request-method'];
      if(!allowed||typeof method!=='string'||!methods.includes(method)||String(req.headers['access-control-request-headers']??'').split(',').some(value=>value.trim()&&!allowedHeaders.includes(value.trim().toLowerCase())))return false;
      res.setHeader('Access-Control-Allow-Methods',methods.join(', '));res.setHeader('Access-Control-Allow-Headers',headers.join(', '));
      // R078: browsers reuse a granted preflight for this long (Chromium caps it at 7200 s, WebKit
      // and Firefox apply their own lower caps). The grant depends only on the static origin/method/
      // header allowlists; authorization is still checked on every actual request.
      res.setHeader('Access-Control-Max-Age',String(PREFLIGHT_MAX_AGE_SECONDS));
      return true;
    },
  };
}
