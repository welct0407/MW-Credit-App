// R199: the recent payment status lights of a borrower record (details.paymentLights), one definition for the single
// read (borrowers.mjs, through the offline bulk client too: scalar parameters only) and the batched read below.
/** R199 (owner, 3 December 2026): details.paymentLights, the recent payment status lights of Metabase question 369
 * (Borrower Detail; project/scripts/metabase/BorrowerLifetimeSummary.mjs), oldest first: one light for each of the latest
 * seven distinct due dates of the borrower's eligible charges (history_eligible already leaves out today and later, zero
 * and default-accounting obligations and invalid sources); all eligible charges of a date combined: 'overdue' when any is
 * still overdue, else 'late' when any was paid late, else 'on_time'. Fewer dates give fewer lights; none gives [].
 * Read from public.reporting_charge_payment_health_v1, never re-derived. Only when the reader may SELECT the view
 * (PAYMENT_LIGHTS_READY): otherwise the field is left out, so the borrower record never fails on it. */
const LIGHTS_VIEW='public.reporting_charge_payment_health_v1';
export const PAYMENT_LIGHTS_READY=`CASE WHEN to_regclass('${LIGHTS_VIEW}') IS NULL THEN false ELSE has_table_privilege(to_regclass('${LIGHTS_VIEW}'),'SELECT') END`;
export const paymentLightsSql=filter=>`WITH daily AS (SELECT h.borrower_id,h.due_date,count(*) FILTER (WHERE h.is_overdue) AS overdue,count(*) FILTER (WHERE NOT h.is_overdue AND NOT h.on_time) AS paid_late,
 row_number() OVER (PARTITION BY h.borrower_id ORDER BY h.due_date DESC) AS n FROM ${LIGHTS_VIEW} h WHERE ${filter} AND h.history_eligible GROUP BY h.borrower_id,h.due_date)
 SELECT borrower_id AS "borrowerId",due_date::text AS date,CASE WHEN overdue>0 THEN 'overdue' WHEN paid_late>0 THEN 'late' ELSE 'on_time' END AS status FROM daily WHERE n<=7 ORDER BY borrower_id COLLATE "C",due_date`;
/** The lights of many borrowers in one statement (the view is evaluated once): ids (text[]) or null for every borrower.
 * Returns a Map borrower id => lights (a borrower without eligible charges is absent: []), or null when the reader may
 * not SELECT the view (the field is then left out, as readBorrowerRecord does). The offline walk and the targeted delta
 * hand it to readBorrowerRecord (options.paymentLights), so a page of borrowers costs one view evaluation, not one each. */
export async function readPaymentLights(client,ids=null){
 if((await client.query(`SELECT ${PAYMENT_LIGHTS_READY} AS ready`)).rows[0]?.ready!==true)return null;
 const lights=new Map();
 for(const {borrowerId,date,status} of (await client.query(paymentLightsSql(ids?'h.borrower_id=ANY($1::text[])':'true'),ids?[ids]:[])).rows){if(!lights.has(borrowerId))lights.set(borrowerId,[]);lights.get(borrowerId).push({date,status})}
 return lights;
}
