// R211: the proposed payment account of a borrower record (details.proposedPaymentAccount), one definition for the single
// read (borrowers.mjs) and the batched read of the offline walk and the targeted delta (offline-dataset-chunks.mjs). The
// fence follows R208 (closing-amount.mjs).
/** R211 (owner, 5 December 2026): the account, SCB or TTB, the daily charge generation proposed for the borrower to
 * transfer today's due amount into (public.pwa_payment_account_proposals, V162; written by
 * pwa_propose_payment_accounts_v1, never derived here): today's row (Bangkok business date) as {bank, accountId, label},
 * label the proposed account's "Account Label" (the bank name when the account is gone). null without a row for today.
 * The field is left out only when the reader may not SELECT the table (PROPOSED_ACCOUNT_READY) or the read fails, so the
 * borrower record never fails on it; a write never reads it (null option, field left out). */
const TABLE='public.pwa_payment_account_proposals';
export const PROPOSED_ACCOUNT_READY=`CASE WHEN to_regclass('${TABLE}') IS NULL THEN false ELSE has_table_privilege(to_regclass('${TABLE}'),'SELECT') END`;
/** The statement budget of the one-borrower read (the borrower record route), as R208. */
export const PROPOSED_ACCOUNT_STATEMENT_MS=2000;
/** The budget of the all-borrower read of the offline walk and the listed read of the targeted delta (one indexed day). */
export const PROPOSED_ACCOUNT_BATCH_STATEMENT_MS=6000;
/** One statement: today's proposals (of the listed borrowers, $1 text[], or of all) with their account labels. */
export const proposedAccountSql=listed=>`SELECT p.borrower_id AS "borrowerId",p.bank,p.cash_account_id AS "accountId",coalesce(a."Account Label",p.bank) AS label
 FROM ${TABLE} p LEFT JOIN public."Cash Accounts" a ON a."Row ID"=p.cash_account_id
 WHERE p.business_date=(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date${listed?' AND p.borrower_id=ANY($1::text[])':''}`;
/** The read behind its failure fence, on a client inside a transaction (never a bulkReadClient batch), exactly as R208:
 * a savepoint, a statement timeout for this statement only, the read, then ROLLBACK TO and RELEASE on success and on
 * failure alike. Any error answers null (the field left out) and leaves the transaction usable; only a cancelled offline
 * read is rethrown. */
export async function readProposedAccountsFenced(client,ids=null,statementMs=PROPOSED_ACCOUNT_STATEMENT_MS){
 let rows;
 try{
  await client.query('SAVEPOINT proposed_account');
  try{
   await client.query(`SET LOCAL statement_timeout='${statementMs}ms'`);
   rows=(await client.query(proposedAccountSql(!!ids),ids?[ids]:[])).rows;
  }catch(error){if(error?.message==='offline_read_cancelled')throw error;rows=null}
  await client.query('ROLLBACK TO SAVEPOINT proposed_account');await client.query('RELEASE SAVEPOINT proposed_account');
 }catch(error){if(error?.message==='offline_read_cancelled')throw error;return null}
 if(!rows)return null;
 const proposals=new Map();for(const {borrowerId,bank,accountId,label} of rows)proposals.set(borrowerId,{bank,accountId:accountId??null,label});
 return proposals;
}
/** The proposals of many borrowers in one statement (the offline walk and the targeted delta, with the batch budget): ids
 * (text[]) or null for every borrower. A Map borrower id => {bank, accountId, label} (a borrower without a row today is
 * absent: null), or null when the reader may not SELECT the table or the read failed (the field is then left out). */
export async function readProposedAccounts(client,ids=null){
 if((await client.query(`SELECT ${PROPOSED_ACCOUNT_READY} AS ready`)).rows[0]?.ready!==true)return null;
 return readProposedAccountsFenced(client,ids,PROPOSED_ACCOUNT_BATCH_STATEMENT_MS);
}
/** The field of a borrower record from a Map (null when absent), or none for null. */
export const proposedAccountOf=(proposals,id)=>proposals?{proposedPaymentAccount:proposals.has(id)?proposals.get(id):null}:{};
