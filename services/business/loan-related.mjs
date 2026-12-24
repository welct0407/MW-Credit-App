import {validBorrowerId} from './borrowers.mjs';
import {LATE_CHARGE_SCHEMA_SQL} from '../lib/late-charge-schema.mjs';
import {entryKindSql} from './charges.mjs';
const validDate=value=>typeof value==='string'&&value>='0001-01-01'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
/** Explicit related-record queries; source providers/guards retain all financial ownership. */
export async function readLoanRelated(client,loanId,kind,{limit=25,cursor=null}={}){
 if(!validBorrowerId(loanId)||!['charges','payments'].includes(kind)||!Number.isInteger(limit)||limit<1||limit>100)throw Error('invalid_request');
 let after=null;if(cursor!==null){try{if(typeof cursor!=='string'||cursor.length>4096)throw Error();after=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));if(JSON.stringify(Object.keys(after).sort())!==JSON.stringify(['date','id','kind','loanId','v'])||after.v!==2||after.kind!==kind||after.loanId!==loanId||!(after.date===null||validDate(after.date))||!validBorrowerId(after.id)||Buffer.from(JSON.stringify(after)).toString('base64url')!==cursor)throw Error()}catch{throw Error('invalid_request')}}
 // R118: the parent read also answers whether V132's late columns exist (no extra round trip).
 const parent=await client.query(`SELECT 1 AS present,(${LATE_CHARGE_SCHEMA_SQL}) AS late FROM public."Loans" WHERE "Row ID"=$1`,[loanId]);if(!parent.rowCount)return null;const late=parent.rows?.[0]?.late===true;
 const source=kind==='charges'?'c':'p',date=kind==='charges'?'c."Charge Date"':'p."Payment Date"',id=`${source}."Row ID" COLLATE "C"`;
 const page=`AND (NOT $2::boolean OR ($3::date IS NULL AND ${date} IS NULL AND ${id}>$4::text COLLATE "C") OR ($3::date IS NOT NULL AND (${date}<$3::date OR ${date} IS NULL OR (${date}=$3::date AND ${id}>$4::text COLLATE "C")))) ORDER BY ${date} DESC NULLS LAST,${id} ASC LIMIT $5`;
 // R219: a payment that also paid another loan's charges (a split rebate offset, a Lump Sum or selected charges across
 // loans) shows the amount it applied to this loan (its repayments on this loan's charges); paymentAmount then carries
 // the payment's whole Amount Received. A payment on this loan only keeps its Amount Received and paymentAmount null.
 const share=`LEFT JOIN LATERAL (SELECT coalesce(bool_or(c."Ref Loans" IS DISTINCT FROM $1),false) AS split,coalesce(sum(CASE WHEN c."Ref Loans"=$1 THEN coalesce(r."Principal Paid"::numeric,0)+coalesce(r."Interest Paid"::numeric,0)+${late?'coalesce(r."Late Charge Paid"::numeric,0)':'0'} END),0) AS applied FROM public."Repayments" r JOIN public."Charges" c ON c."Row ID"=r."Ref Charges" WHERE r."Ref Payment"=p."Row ID") s ON true`;
 const query=kind==='charges'?`SELECT c."Row ID" id,c."Charge Date"::text AS date,c."Principal Due"::numeric::text AS principal,c."Interest Due"::numeric::text AS interest,${late?'c."Late Charge Due"':'0'}::numeric::text AS "lateCharge",c."Amount Remaining"::numeric::text AS remaining,c."Notes" notes,${entryKindSql('c."Row ID"')} AS "entryKind" FROM public."Charges" c WHERE c."Ref Loans"=$1 ${page}`:`SELECT p."Row ID" id,p."Payment Date"::text AS date,CASE WHEN s.split THEN s.applied ELSE p."Amount Received"::numeric END::text AS amount,CASE WHEN s.split THEN p."Amount Received"::numeric END::text AS "paymentAmount",p."Payment Method" AS method,p."Status" status,p."Notes" notes FROM public."Payments" p ${share} WHERE (p."Ref Target Loan"=$1 OR EXISTS(SELECT 1 FROM public."Repayments" r JOIN public."Charges" c ON c."Row ID"=r."Ref Charges" WHERE r."Ref Payment"=p."Row ID" AND c."Ref Loans"=$1)) ${page}`;
 const rows=(await client.query(query,[loanId,after!==null,after?.date??null,after?.id??null,limit+1])).rows,items=rows.slice(0,limit),last=items.at(-1);
 return {items,nextCursor:rows.length>limit?Buffer.from(JSON.stringify({v:2,loanId,kind,date:last.date,id:last.id})).toString('base64url'):null};
}
