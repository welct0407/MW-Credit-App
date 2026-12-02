/** Offline dataset domains. Protocol 1 (one whole-domain response) is retired; protocol 2 chunks
 * (offline-dataset-chunks.mjs) and protocol 3 deltas (offline-dataset-delta.mjs) remain. */
export const offlineDomains=Object.freeze(['records','collection','cash','management']);

/** Internal readers only: batch identical SELECT templates without changing their
 * projections, nullable values, ordering, or financial SQL providers. Each group
 * is one indexed lateral SQL read, rather than one database roundtrip per row. */
/** ordered (R197): rows come back through row_to_json, which keeps the statement's column order (to_jsonb sorts an
 * object's keys), so a page fetched in a batch is the same bytes as the page fetched row by row.
 * Column types, for both forms (the rows travel as JSON, not through the driver's type parsers):
 * - the same value either way: text and varchar, boolean, smallint and integer, json and jsonb, null;
 * - not the same: bigint and numeric arrive as JSON numbers where the driver gives strings (count(*) is a bigint); date
 *   and timestamp arrive as ISO JSON text where the driver gives a Date or PostgreSQL's text form; money and bytea differ
 *   too. A statement read through this client casts such a column to text itself.
 * One tolerated exception: the payment draft's "invalidComponents" (a count, bigint) is read only through Number() and
 * never emitted. The drift lab (tests/integration/offline-walk-batch-lab.test.mjs) reads every batched statement of a
 * walk a second time through the driver and fails on any other column whose type differs. */
export function bulkReadClient(client,{ordered=false}={}){
 let pending=[],scheduled=false;
 async function flush(){
  const queue=pending;pending=[];scheduled=false;
  const groups=new Map();
  for(const item of queue){const key=item.sql+'\0'+item.params.map(value=>value===null?'null':typeof value).join(',');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item)}
  for(const group of groups.values()){
   try{
    const {sql,params}=group[0];
    if(!params.length){const result=await client.query(sql);for(const item of group)item.resolve({rows:structuredClone(result.rows),rowCount:result.rowCount});continue;}
    const replaced=sql.replace(/\$(\d+)\b/g,(_,number)=>{const index=Number(number)-1;if(index>=params.length)throw Error('Invalid internal bulk parameter');const type=typeof params[index];return `(batch.args->>${index})${type==='number'?'::integer':type==='boolean'?'::boolean':''}`});
    const result=await client.query(`SELECT batch.ordinality AS "batchIndex",(SELECT ${ordered?`coalesce(json_agg(row_to_json(source)),'[]'::json)`:`coalesce(jsonb_agg(to_jsonb(source)),'[]'::jsonb)`} FROM (${replaced}) source) AS values FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS batch(args,ordinality)`,[JSON.stringify(group.map(item=>item.params))]);
    const rows=group.map(()=>[]);for(const row of result.rows)rows[Number(row.batchIndex)-1]=row.values;
    group.forEach((item,index)=>{item.resolve({rows:rows[index],rowCount:rows[index].length})});
   }catch(error){for(const item of group)item.reject(error)}
  }
 }
 return {query(sql,params=[]){
  if(typeof sql!=='string'||!/^\s*(SELECT|WITH)\b/i.test(sql)||/;|\b(?:INSERT|UPDATE|DELETE|CALL|COPY|FOR\s+UPDATE)\b/i.test(sql)||params.some(value=>value!==null&&!['string','boolean','number'].includes(typeof value)))return Promise.reject(Error('Invalid internal bulk read'));
  return new Promise((resolve,reject)=>{pending.push({sql,params,resolve,reject});if(!scheduled){scheduled=true;queueMicrotask(()=>void flush())}});
 }};
}
