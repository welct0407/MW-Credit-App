// R208: the closing amount today of a borrower record (details.closingAmountToday), one definition for the single read
// (borrowers.mjs) and the batched read of the offline walk and the targeted delta (offline-dataset-chunks.mjs). The
// fence follows R206 (bcg-category.mjs).
/** R208 (owner, 4 December 2026), R209 (owner, 4 December 2026: one closing calculation for the Close loan button and this
 * number): the amount that closes all the borrower's open loans ("Loan Status" ยังไม่ปิดยอด) today (Bangkok), the sum of
 * public.loan_closing_quote_v1(loan, today).amount (V159) over every open loan but a defaulted one (rule D: not closable,
 * left out): auto daily interest the Loan Close amount (interest accrued), auto charges off the interest billed, instalment
 * the remaining schedule; a loan that cannot close as it stands (reconcile) counts its principal not repaid plus the
 * interest and late charge it owes, the quote's own amount. Never re-derived here.
 * The borrower's sum in whole baht (rounded) as text; "0" without an open loan that counts (only defaulted loans, or none).
 * The field is left out only when the reader may not EXECUTE the quote (CLOSING_AMOUNT_READY) or the read fails, so the
 * borrower record never fails on it. A request evaluates it once (readClosingAmounts) and hands the Map to
 * readBorrowerRecord (options.closingAmount). */
const QUOTE='public.loan_closing_quote_v1(text,date)';
export const CLOSING_AMOUNT_READY=`CASE WHEN to_regprocedure('${QUOTE}') IS NULL THEN false ELSE has_function_privilege(to_regprocedure('${QUOTE}'),'EXECUTE') END`;
/** The statement budget of the one-borrower read (the borrower record route), inside the request's own
 * (services/lib/budget.mjs: command 8 s, reader 5 s). */
export const CLOSING_AMOUNT_STATEMENT_MS=2000;
/** The budget of the all-borrower read of the offline walk and the listed read of the targeted delta (Chase, Forge: the
 * Loan Close quote costs 50 to 90 ms a loan, about 2 to 4 s for PROD's open daily-interest loans): 6 s, still under the
 * command statement budget (8 s) and the pool's client query timeout (9 s), so the fence, not the request, ends a slow read. */
export const CLOSING_AMOUNT_BATCH_STATEMENT_MS=6000;
/** One statement: every open loan (of the listed borrowers, $1 text[], or of all), its closing quote, defaulted loans left
 * out, summed by borrower. */
export const closingAmountSql=listed=>`SELECT x."borrowerId",round(sum(x.amount))::text AS amount FROM (
 SELECT l."Ref Borrowers" AS "borrowerId",(q.quote->>'amount')::numeric AS amount,q.quote->>'rule' AS rule
 FROM public."Loans" l CROSS JOIN LATERAL (SELECT public.loan_closing_quote_v1(l."Row ID",(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date) AS quote) q
 WHERE l."Loan Status"='ยังไม่ปิดยอด' AND l."Ref Borrowers" IS NOT NULL${listed?' AND l."Ref Borrowers"=ANY($1::text[])':''}) x
 WHERE x.rule IS DISTINCT FROM 'D' GROUP BY x."borrowerId"`;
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
