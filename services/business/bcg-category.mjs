// R206: the BCG category of a borrower record (details.bcgCategory), one definition for the single read (borrowers.mjs)
// and the batched read of the offline walk and the targeted delta (offline-dataset-chunks.mjs).
/** R206 (owner, 4 December 2026): details.bcgCategory, the borrower's current BCG Matrix quadrant as Metabase question 378
 * shows it (Borrower Detail "BCG category"; project/scripts/metabase/BorrowerDetailCategory.mjs), read from
 * public.reporting_borrower_matrix_v3, never re-derived. A code, the PWA holds the labels: 'star', 'cash_cow',
 * 'question_mark', 'dog', or 'unclassified' ('Unclassified' and any other text); null when the borrower has no row (outside
 * the active cohort; question 378's "Outside active cohort"). The field is left out when the reader may not SELECT the
 * view (BCG_CATEGORY_READY) or the read fails, so the borrower record never fails on it.
 * The view ranks each borrower against whole-cohort window totals, so filtering by borrower does not make it cheaper: a
 * request evaluates it once (readBcgCategories) and hands the Map to readBorrowerRecord (options.bcgCategory). */
const BCG_VIEW='public.reporting_borrower_matrix_v3';
export const BCG_CATEGORY_READY=`CASE WHEN to_regclass('${BCG_VIEW}') IS NULL THEN false ELSE has_table_privilege(to_regclass('${BCG_VIEW}'),'SELECT') END`;
/** The statement budget of the one view read (inside the request's own, services/lib/budget.mjs: command 8 s, reader 5 s). */
export const BCG_STATEMENT_MS=2000;
const codes=new Map([['Star','star'],['Cash Cow','cash_cow'],['Question Mark','question_mark'],['Dog','dog']]);
/** The code of a view quadrant: null (no quadrant) stays null; text outside the four quadrants is 'unclassified'. */
export const bcgCategoryCode=quadrant=>quadrant==null?null:codes.get(quadrant)??'unclassified';
/** The view read behind its failure fence, on a client inside a transaction (never a bulkReadClient batch): a savepoint,
 * a 2 s statement timeout for this statement only, the read, then ROLLBACK TO and RELEASE on success and on failure
 * alike: the read changes nothing, and rolling the savepoint back also restores the request's own statement_timeout (a
 * SET LOCAL made inside a released savepoint would last to the end of the transaction). Any error (a slow or failing view)
 * answers null, the field left out, and leaves the transaction usable; only a cancelled offline read is rethrown. */
export async function readBcgCategoriesFenced(client,ids=null){
 let rows;
 try{
  await client.query('SAVEPOINT bcg');
  try{
   await client.query(`SET LOCAL statement_timeout='${BCG_STATEMENT_MS}ms'`);
   rows=(await client.query(`SELECT m.borrower_id AS "borrowerId",m.quadrant FROM ${BCG_VIEW} m${ids?' WHERE m.borrower_id=ANY($1::text[])':''}`,ids?[ids]:[])).rows;
  }catch(error){if(error?.message==='offline_read_cancelled')throw error;rows=null}
  await client.query('ROLLBACK TO SAVEPOINT bcg');await client.query('RELEASE SAVEPOINT bcg');
 }catch(error){if(error?.message==='offline_read_cancelled')throw error;return null}
 if(!rows)return null;
 const categories=new Map();for(const {borrowerId,quadrant} of rows)categories.set(borrowerId,bcgCategoryCode(quadrant));
 return categories;
}
/** The categories of many borrowers in one evaluation of the view: ids (text[]) or null for every borrower. A Map borrower
 * id => code (a borrower outside the cohort is absent: null), or null when the reader may not SELECT the view or the read
 * failed (the field is then left out). */
export async function readBcgCategories(client,ids=null){
 if((await client.query(`SELECT ${BCG_CATEGORY_READY} AS ready`)).rows[0]?.ready!==true)return null;
 return readBcgCategoriesFenced(client,ids);
}
