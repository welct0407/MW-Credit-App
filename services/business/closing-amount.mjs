// R208: the closing amount today of a borrower record (details.closingAmountToday), one definition for the single read
// (borrowers.mjs) and the batched read of the offline walk and the targeted delta (offline-dataset-chunks.mjs). The
// fence follows R206 (bcg-category.mjs).
/** R208 (owner, 4 December 2026; rule by Archie): the amount that closes all the borrower's open loans ("Loan Status"
 * ยังไม่ปิดยอด) today (Bangkok), every open loan counted:
 * 1. a daily-interest loan (ดอกเบี้ยรายวัน) that public.loan_rollover_calculation_v1(loan, today, 0) quotes (eligible):
 *    its settlement, the Loan Close amount of loan_close_calculation_v83 (the lab proves they are equal), never re-derived;
 * 2. every other open loan (instalment, auto charge off, a loss posted, a payment Processing or in Error, reconcile):
 *    CLOSING_FALLBACK_SQL, "the principal plus all the outstanding charges" (owner).
 * The borrower's sum in whole baht (rounded) as text; "0" without an open loan (a loan always has a principal amount: a
 * trigger refuses NULL; greatest() would read a NULL difference as 0).
 * The field is left out only when the reader may not EXECUTE the quote (CLOSING_AMOUNT_READY) or the read fails, so the
 * borrower record never fails on it. A request evaluates it once (readClosingAmounts) and hands the Map to
 * readBorrowerRecord (options.closingAmount). */
const QUOTE='public.loan_rollover_calculation_v1(text,date,numeric)';
export const CLOSING_AMOUNT_READY=`CASE WHEN to_regprocedure('${QUOTE}') IS NULL THEN false ELSE has_function_privilege(to_regprocedure('${QUOTE}'),'EXECUTE') END`;
/** The statement budget of the one-borrower read (the borrower record route), inside the request's own
 * (services/lib/budget.mjs: command 8 s, reader 5 s). */
export const CLOSING_AMOUNT_STATEMENT_MS=2000;
/** The budget of the all-borrower read of the offline walk and the listed read of the targeted delta (Chase, Forge: the
 * Loan Close quote costs 50 to 90 ms a loan, about 2 to 4 s for PROD's open daily-interest loans): 6 s, still under the
 * command statement budget (8 s) and the pool's client query timeout (9 s), so the fence, not the request, ends a slow read. */
export const CLOSING_AMOUNT_BATCH_STATEMENT_MS=6000;
/** Rule 2 for open loan l (Archie): the principal not yet repaid, plus the interest and late charge still owed on every
 * recorded charge of any date (a charge's principal is never added: it is in the principal not yet repaid); default loss
 * (df10:) charges excluded. */
export const CLOSING_FALLBACK_SQL=`(greatest(0,l."Principal Amount"::numeric-coalesce((SELECT sum(r."Principal Paid"::numeric) FROM public."Repayments" r WHERE r."Ref Loans"=l."Row ID"),0))
 +coalesce((SELECT sum(greatest(0,coalesce(c."Interest Due"::numeric,0)-p.i)+greatest(0,coalesce(c."Late Charge Due"::numeric,0)-p.lt))
  FROM public."Charges" c LEFT JOIN LATERAL (SELECT coalesce(sum(r."Interest Paid"::numeric),0) i,coalesce(sum(r."Late Charge Paid"::numeric),0) lt FROM public."Repayments" r WHERE r."Ref Charges"=c."Row ID") p ON true
  WHERE c."Ref Loans"=l."Row ID" AND NOT starts_with(c."Row ID",'df10:')),0))`;
const DAILY_INTEREST='ดอกเบี้ยรายวัน';
/** One statement: every open loan (of the listed borrowers, $1 text[], or of all), the quote asked only of daily-interest
 * loans, summed by borrower. */
export const closingAmountSql=listed=>`SELECT x."borrowerId",round(sum(x.amount))::text AS amount FROM (
 SELECT l."Ref Borrowers" AS "borrowerId",CASE WHEN (q.quote->>'eligible')='true' THEN (q.quote->>'settlement')::numeric ELSE ${CLOSING_FALLBACK_SQL} END AS amount
 FROM public."Loans" l CROSS JOIN LATERAL (SELECT CASE WHEN l."Loan Type"='${DAILY_INTEREST}' THEN public.loan_rollover_calculation_v1(l."Row ID",(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date,0) END AS quote) q
 WHERE l."Loan Status"='ยังไม่ปิดยอด' AND l."Ref Borrowers" IS NOT NULL${listed?' AND l."Ref Borrowers"=ANY($1::text[])':''}) x GROUP BY x."borrowerId"`;
/** The read behind its failure fence, on a client inside a transaction (never a bulkReadClient batch): a savepoint, a
 * statement timeout for this statement only (statementMs: 2 s for one borrower, CLOSING_AMOUNT_BATCH_STATEMENT_MS for the
 * walk and the delta), the read, then ROLLBACK TO and RELEASE on success and on failure alike (as
 * R206: rolling back restores the request's own statement_timeout, which a released SET LOCAL would not). Any error
 * answers null (the field left out) and leaves the transaction usable; only a cancelled offline read is rethrown. */
export async function readClosingAmountsFenced(client,ids=null,statementMs=CLOSING_AMOUNT_STATEMENT_MS){
 let rows;
 try{
  await client.query('SAVEPOINT closing_amount');
  try{
   await client.query(`SET LOCAL statement_timeout='${statementMs}ms'`);
   rows=(await client.query(closingAmountSql(!!ids),ids?[ids]:[])).rows;
  }catch(error){if(error?.message==='offline_read_cancelled')throw error;rows=null}
  await client.query('ROLLBACK TO SAVEPOINT closing_amount');await client.query('RELEASE SAVEPOINT closing_amount');
 }catch(error){if(error?.message==='offline_read_cancelled')throw error;return null}
 if(!rows)return null;
 const amounts=new Map();for(const {borrowerId,amount} of rows)amounts.set(borrowerId,amount??'0');
 return amounts;
}
/** The closing amounts of many borrowers in one statement (the offline walk and the targeted delta, with the batch
 * budget): ids (text[]) or null for every borrower. A Map borrower id => amount text (a borrower without an open loan is
 * absent: "0"), or null when the reader may not EXECUTE the quote or the
 * read failed (the field is then left out). */
export async function readClosingAmounts(client,ids=null){
 if((await client.query(`SELECT ${CLOSING_AMOUNT_READY} AS ready`)).rows[0]?.ready!==true)return null;
 return readClosingAmountsFenced(client,ids,CLOSING_AMOUNT_BATCH_STATEMENT_MS);
}
/** The field of a borrower record from a Map ("0" when absent), or none for null. */
export const closingAmountOf=(amounts,id)=>amounts?{closingAmountToday:amounts.has(id)?amounts.get(id):'0'}:{};
