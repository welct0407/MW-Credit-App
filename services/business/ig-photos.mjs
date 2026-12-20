// R226 B11: the Instagram profile photos of linked accounts (public.borrower_ig_accounts, V170) in this environment's
// private bucket, one object per account (<prefix><account id>), overwritten on refresh. Only the command service holds
// the bucket (Terraform google_storage_bucket.ig_photos); no listing, no public or signed URLs. The row's photo_sha256
// says which bytes are current; the avatar read checks the bytes against it.
import {createHash} from 'node:crypto';
import {statementTimeoutSql,lockTimeoutSql} from '../lib/budget.mjs';
import {validIgAccountId} from './ig-accounts.mjs';
import {logUnavailable} from '../lib/log.mjs';

export const IG_PHOTO_MAX_BYTES=524288;
/** A photo not sent or confirmed by Muse for this long is deleted (Will, 20 December 2026). */
export const IG_PHOTO_STALE_DAYS=30;
/** A photo Muse sends again with the same digest is rewritten (and its time renewed) at most this often, so the object is
 * never older than its row says (the bucket's lifecycle rule deletes objects 35 days after their last write). */
export const IG_PHOTO_REFRESH_HOURS=12;
const TABLE='public.borrower_ig_accounts';
const gcsNotFound=error=>error?.code===404||error?.code==='OBJECT_NOT_FOUND';
export const sha256Hex=bytes=>createHash('sha256').update(bytes).digest('hex');
/** The content type by magic bytes: JPEG (FF D8 FF) or PNG (the 8-byte signature); anything else is null. */
export function photoType(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<8)return null;
 if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
 if(bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))return 'image/png';
 return null;
}

/** The photo objects of one bucket and prefix. get answers null for a missing object; delete ignores one. */
export function createIgPhotoStore(storage,{bucket,prefix}){
 if(!storage||typeof storage.bucket!=='function'||typeof bucket!=='string'||!/^mw-credit-app-(dev|prod)-ig-photos-[0-9]+$/.test(bucket)||typeof prefix!=='string'||!/^ig-profile-photos\/(dev|prod)\/$/.test(prefix))throw Error('Invalid Instagram photo store');
 const file=id=>{if(!validIgAccountId(id))throw Error('Invalid Instagram account id');return storage.bucket(bucket).file(prefix+id);};
 return Object.freeze({
  async put(id,bytes,contentType){
   if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>IG_PHOTO_MAX_BYTES||photoType(bytes)!==contentType)throw Error('Invalid Instagram photo');
   await file(id).save(bytes,{resumable:false,validation:'crc32c',metadata:{contentType,cacheControl:'no-store'}});
  },
  async get(id){
   try{const [bytes]=await file(id).download({validation:'crc32c'});return bytes;}
   catch(error){if(gcsNotFound(error))return null;throw error;}
  },
  async delete(id){
   try{await file(id).delete();}catch(error){if(!gcsNotFound(error))throw error;}
  },
 });
}

/**
 * Deletes the photos that must go: rows in state removing (the account left its borrower; the row goes after the object)
 * and linked rows whose photo was not refreshed for 30 days (the photo columns are cleared and the initials return). One
 * row at a time under its row lock (SKIP LOCKED: a row a Muse call holds is left for the next pass), the object first,
 * so a failure leaves the row to be retried. Bounded by `limit` rows and a deadline; never throws.
 */
export function createIgPhotoCleanup({pool,guardConnection,photos,log=logUnavailable}){
 if(!pool||typeof guardConnection!=='function'||!photos)throw Error('Invalid Instagram photo cleanup');
 return async function cleanup({limit=20,deadline=Date.now()+2500}={}){
  const result={deleted:0,cleared:0,failed:0};
  let candidates;
  try{candidates=await transaction(pool,guardConnection,async client=>(await client.query(`SELECT t.id FROM ${TABLE} t
    WHERE t.photo_sha256 IS NOT NULL AND (t.state='removing' OR t.photo_fetched_at<clock_timestamp()-interval '${IG_PHOTO_STALE_DAYS} days')
    ORDER BY t.photo_fetched_at,t.id COLLATE "C" LIMIT $1`,[limit])).rows.map(row=>row.id),true);}
  catch(error){log('ig_photo_cleanup_unavailable',error);return result;}
  for(const id of candidates){
   if(Date.now()>=deadline)break;
   try{
    const outcome=await transaction(pool,guardConnection,async client=>{
     const row=(await client.query(`SELECT t.state,t.state='removing' OR t.photo_fetched_at<clock_timestamp()-interval '${IG_PHOTO_STALE_DAYS} days' AS due
       FROM ${TABLE} t WHERE t.id=$1 AND t.photo_sha256 IS NOT NULL FOR UPDATE SKIP LOCKED`,[id])).rows[0];
     if(!row?.due)return null;
     await photos.delete(id);
     if(row.state==='removing'){await client.query(`DELETE FROM ${TABLE} WHERE id=$1 AND state='removing'`,[id]);return 'deleted';}
     await client.query(`UPDATE ${TABLE} SET photo_sha256=NULL,photo_content_type=NULL,photo_bytes=NULL,photo_fetched_at=NULL,updated_at=clock_timestamp() WHERE id=$1`,[id]);
     return 'cleared';
    });
    if(outcome)result[outcome]++;
   }catch(error){result.failed++;log('ig_photo_cleanup_failed',error);}
  }
  return result;
 };
}

/** One short transaction on a guarded connection with the command budget; the client is discarded when ROLLBACK fails. */
export async function transaction(pool,guardConnection,work,readonly=false){
 let client,quarantine=false,commitStarted=false;
 try{
  client=await pool.connect();
  await client.query(readonly?'BEGIN READ ONLY':'BEGIN');await guardConnection(client);
  await client.query(statementTimeoutSql('command'));await client.query(lockTimeoutSql);
  const value=await work(client);
  commitStarted=true;await client.query('COMMIT');
  return value;
 }catch(error){
  quarantine=commitStarted;try{await client?.query('ROLLBACK');}catch{quarantine=true;}
  throw error;
 }finally{try{client?.release(quarantine);}catch{/* The release cannot change the outcome. */}}
}
