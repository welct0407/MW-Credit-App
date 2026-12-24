// R243: one set of measures for the app, Metabase and Muse (owner approval of the design, 24 December 2026: "Approve design only";
// authority for Metabase, same day: "also change Metabase"). Metabase reads loan_manager_prod, so --apply runs only after V174-V176
// are applied to PROD. Dashboard 32 and the models it reads; ids, collections, permissions, filters and layout are kept.
//   --prepare  capture the private baseline (cards, dashboard 32) outside the repository; refuses to overwrite one.
//   --trial    run every edited query before/after on live data, read only (models are expanded inline).
//   --apply    refuses when a touched object no longer equals the baseline (or this change); then writes cards, then titles.
//   --verify   every edited object equals the plan, everything else on the dashboard is unchanged, every card on it answers.
//   --rollback restore the baseline definitions.
// Gross profit = interest + late charges, write-offs and recoveries left out. Last 30 days = today and the 29 days before.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {api,assertSource,privateDirFor} from './ReportingApi.mjs';

const DASHBOARD=32;
const EDITS={
 71:[[`       CASE WHEN r.writeoff THEN r."Principal Paid"::numeric ELSE 0 END AS "Principal Write-off"\nFROM ledger r`,
`       CASE WHEN r.writeoff THEN r."Principal Paid"::numeric ELSE 0 END AS "Principal Write-off",
       -- R243: gross profit = interest + late charges, write-offs and recoveries left out. "Principal Write-off" is net of recoveries.
       CASE WHEN r.writeoff THEN 0 ELSE coalesce(r."Late Charge Paid"::numeric,0) END AS "Late Charge Paid",
       CASE WHEN r.writeoff THEN 0 ELSE r."Interest Paid"::numeric+coalesce(r."Late Charge Paid"::numeric,0) END AS "Gross Profit",
       CASE WHEN r."Payment Date" BETWEEN c.today-29 AND c.today AND NOT r.writeoff THEN r."Interest Paid"::numeric+coalesce(r."Late Charge Paid"::numeric,0) ELSE 0 END AS "Gross Profit 30D",
       CASE WHEN r."Payment Date" BETWEEN c.today-7 AND c.today-1 AND NOT r.writeoff THEN r."Interest Paid"::numeric+coalesce(r."Late Charge Paid"::numeric,0) ELSE 0 END AS "Gross Profit Recent 7D",
       CASE WHEN r."Payment Date" BETWEEN c.today-14 AND c.today-8 AND NOT r.writeoff THEN r."Interest Paid"::numeric+coalesce(r."Late Charge Paid"::numeric,0) ELSE 0 END AS "Gross Profit Prior 7D"\nFROM ledger r`,1]],
 72:[[`sum("Interest 30D") interest_30d`,`sum("Gross Profit 30D") interest_30d`,1]],
 73:[[`sum("Interest Paid")`,`sum("Gross Profit")`,1],[`sum("Interest 30D")`,`sum("Gross Profit 30D")`,1],[`sum("Interest Recent 7D")`,`sum("Gross Profit Recent 7D")`,1],[`sum("Interest Prior 7D")`,`sum("Gross Profit Prior 7D")`,1]],
 77:[[`sum("Principal Paid"+"Interest Paid")`,`sum("Principal Paid"+"Gross Profit")`,1]],
 217:[[`s."Interest Paid"`,`s."Gross Profit"`,1],[`AS "Gross interest"`,`AS "Gross profit"`,1]],
 220:[[`s."Interest Paid"`,`s."Gross Profit"`,1],[`AS "Gross interest"`,`AS "Gross profit"`,1]],
 233:[[`p."Interest Paid"`,`p."Gross Profit"`,2],[`"Interest in selected period"`,`"Gross profit in selected period"`,1]],
 235:[[`p."Interest Paid"`,`p."Gross Profit"`,2]],
 254:[[`SELECT CASE WHEN bool_and(overdue_amount IS NOT NULL) THEN sum(overdue_amount) END AS "Overdue ฿" FROM public.reporting_borrower_payment_health_v1`,`SELECT coalesce(sum("Overdue Amount"::numeric),0) AS "Overdue ฿" FROM public.olap_borrowers_analytics`,1]],
 293:[[`SELECT h.overdue_amount AS "Overdue ฿" FROM chosen c LEFT JOIN public.reporting_borrower_payment_health_v1 h USING(borrower_id)`,`SELECT coalesce(b."Overdue Amount"::numeric,0) AS "Overdue ฿" FROM chosen c LEFT JOIN public.olap_borrowers_analytics b ON b."Row ID"=c.borrower_id`,1]],
 387:[[`s."Interest Paid"`,`s."Gross Profit"`,1],[`'Gross interest'`,`'Gross profit'`,1]],
 389:[[`(SELECT people FROM s WHERE status='Overdue')`,`(SELECT sum(people) FROM s WHERE status IN ('Overdue','Long Overdue'))`,1],
  [`(SELECT CASE WHEN bool_and(overdue_amount IS NOT NULL) THEN sum(overdue_amount) END FROM public.reporting_borrower_payment_health_v1)`,`(SELECT coalesce(sum("Overdue Amount"::numeric),0) FROM public.olap_borrowers_analytics)`,1]],
 426:[[`coalesce(x."Interest Paid",0)`,`coalesce(x."Gross Profit",0)`,1]],
 427:[[`x."Interest Paid"`,`x."Gross Profit"`,1]],
 430:[[`x."Interest Paid"`,`x."Gross Profit"`,1],[`'Gross interest'`,`'Gross profit'`,1],[`'Late charges'`,`'· of which late charges'`,1],
  // A period with more recovered than written off must raise net profit, so the sign is kept.
  [`abs(coalesce(sum(x."Principal Write-offs"),0)) writeoffs`,`coalesce(sum(x."Principal Write-offs"),0) writeoffs`,1],[`'Write-offs'`,`'Write-offs less recoveries'`,1]],
 384:[[`-abs(coalesce((SELECT sum(e."Principal Write-offs") FROM {{#186}} e WHERE e."Date" BETWEEN p.s AND p.e),0)) writeoffs`,`-coalesce((SELECT sum(e."Principal Write-offs") FROM {{#186}} e WHERE e."Date" BETWEEN p.s AND p.e),0) writeoffs`,1],[`'Write-offs'`,`'Write-offs less recoveries'`,1]],
 416:[[`-abs("Principal Write-offs")`,`"Principal Write-offs"`,1]],
 431:[[`coalesce(x."Interest Paid",0)`,`coalesce(x."Gross Profit",0)`,1]],
};
// Forecast cash (R243): the plan starts from free cash; what is owed is shown, so it is not entered a second time.
const FREE=[[`c.current_cash,c.cash_status`,`c.current_cash,c.free_cash,c.owed_to_cash_holders,c.pending_rebates,c.unpaid_expenses,c.cash_status`,1],
 [`s.current_cash+f.remaining_interest`,`s.free_cash+f.remaining_interest`,1],[`(s.current_cash IS NOT NULL AND`,`(s.free_cash IS NOT NULL AND`,1]];
Object.assign(EDITS,{
 364:[...FREE,[`reserve AS "Reserve ฿",cash_status AS "Cash source"`,`reserve AS "Reserve ฿",current_cash AS "Business cash held ฿",owed_to_cash_holders AS "Owed to cash holders ฿",pending_rebates AS "Owed to referrers ฿",unpaid_expenses AS "Unpaid expenses ฿",free_cash AS "Free cash ฿",'Amounts owed are already taken off free cash. Do not enter them again.' AS "Note",cash_status AS "Cash source"`,1]],
 365:[...FREE,[`"Business cash now ฿"`,`"Business cash held ฿"`,1]],
 366:FREE,367:FREE,
 368:[...FREE,[`(1,'Current business cash',current_cash),(2,`,`(-3,'Business cash held',current_cash),(-2,'Owed to cash holders',-owed_to_cash_holders),(-1,'Owed to referrers',-pending_rebates),(0,'Unpaid expenses',-unpaid_expenses),(1,'Free cash',free_cash),(2,`,1]],
});
// The borrower cards' fallback range (no Period chosen) follows the same 30 days as the filter.
const PERIOD_CARDS=[281,284,287,288,289,296,297,298,299,300,301,302,304,306,307,316,317,394];
for(const id of PERIOD_CARDS)EDITS[id]=[...(EDITS[id]??[]),['BETWEEN (SELECT today-30 FROM clock) AND (SELECT today-1 FROM clock)','BETWEEN (SELECT today-29 FROM clock) AND (SELECT today FROM clock)',1]];
// Today's dues (R227 B1): borrowers Not Paid, Partially Paid or Fully Paid; received today / (received today + left).
const DUES=`FROM {{#77}} WHERE "Daily Collection Status" IN ('Not Paid','Partially Paid','Fully Paid')`;
const REPLACE={
 252:`SELECT sum("Receipts Today")/nullif(sum("Receipts Today"+"Amount Remaining"),0) AS "Paid percentage" ${DUES}`,
 381:`SELECT coalesce(sum("Receipts Today"),0) AS "Paid",coalesce(sum("Receipts Today"+"Amount Remaining"),0) AS "Due" ${DUES}`,
};
const NAMES={49:'Available cash pool',64:'Due to date · end of day',207:'Available cash pool · selected position',217:'Gross profit · live',220:'Gross profit by loan type · live',
 252:"Today's dues · paid %",365:'Business cash held ฿',381:"Today's dues · paid of due",427:'Gross profit · this and compare'};
// Output columns renamed in the SQL are renamed in the saved and dashboard display settings too.
const COLUMNS={217:['Gross interest','Gross profit'],220:['Gross interest','Gross profit'],233:['Interest in selected period','Gross profit in selected period'],365:['Business cash now ฿','Business cash held ฿']};
const TITLES={49:'Available cash pool',64:'Due to date · end of day',207:'Available cash pool',217:'Gross profit',220:'Gross profit by loan type',252:"Today's dues · paid %",
 281:'Gross profit · period',287:'Gross profit over time · top 5 + others',296:'Gross profit ฿',302:'Gross profit over time',326:'Net earned to date ฿ · after write-offs',333:'Allocated interest ฿ · after write-offs',
 335:'Net earned ฿ · after write-offs',348:'Gross profit · month to date',354:'Gross profit outlook bridge',356:'Cumulative gross profit · actual + projected',359:'Gross profit by loan type',365:'Business cash held ฿',
 381:"Today's dues · paid ฿",391:'Gross profit 30d by borrower · top 4 + rest',394:'Gross profit · period · top 5 + others',401:'Partner positions · after write-offs',416:'+ Write-offs less recoveries',427:'Gross profit',
 368:'Month-end cash bridge · from free cash',366:'Month-end cash ฿ · from free cash'};
const TEXTS={'Gross interest before expenses · categories from Borrower Health.':'Gross profit = interest + late charges, before expenses and write-offs.',
 'Profit = gross interest before expenses · definitions in card descriptions.':'Gross profit = interest + late charges, before expenses and write-offs.',
 'Net profit = Income + Expenses + Write-offs (costs negative).':'Net profit = Income + Expenses + Write-offs less recoveries.'};
const PERIOD_DEFAULT='past29days~';

const ids=[...new Set([...Object.keys(EDITS),...Object.keys(REPLACE),...Object.keys(NAMES)].map(Number))].sort((a,b)=>a-b);
const priv=privateDirFor('r243-align-measures',{under:true});
const file=n=>path.join(priv,n+'.json');
const load=n=>JSON.parse(fs.readFileSync(file(n),'utf8'));
const save=(n,v)=>{fs.mkdirSync(priv,{recursive:true});fs.writeFileSync(file(n),JSON.stringify(v,null,2)+'\n');};
const clone=v=>JSON.parse(JSON.stringify(v));
const get=id=>api('GET','card/'+id);
// At most six requests at a time: Metabase and its database are small and shared with the app.
async function pool(list,fn,n=6){const out=[];let i=0;await Promise.all(Array.from({length:n},async()=>{while(i<list.length){const k=i++;out[k]=await fn(list[k]);}}));return out;}
const nativeOf=c=>c.dataset_query?.stages?.[0]?.native;
export function editSql(id,sql){if(REPLACE[id])return REPLACE[id];
 for(const [a,b,n] of EDITS[id]??[]){const k=sql.split(a).length-1;assert.equal(k,n,`#${id}: expected ${n} of: ${a.slice(0,90)}`);sql=sql.split(a).join(b);}return sql;}
const rename=(id,settings)=>{const c=COLUMNS[id];return c?JSON.parse(JSON.stringify(settings??{}).split(JSON.stringify(c[0]).slice(1,-1)).join(JSON.stringify(c[1]).slice(1,-1))):settings;};
const tag=id=>({id:'r243-model-'+id,name:'#'+id,'display-name':'Model '+id,type:'card','card-id':id});
// The body written for a card: only the keys this change owns.
export function planned(c){const body={};
 if(EDITS[c.id]||REPLACE[c.id]){
  if(REPLACE[c.id])body.dataset_query={database:2,type:'native',native:{query:REPLACE[c.id],'template-tags':{'#77':tag(77)}}};
  else{const q=clone(c.dataset_query);q.stages[0].native=editSql(c.id,q.stages[0].native);body.dataset_query=q;}
 }
 if(NAMES[c.id])body.name=NAMES[c.id];
 if(COLUMNS[c.id])body.visualization_settings=rename(c.id,c.visualization_settings);
 return body;}
export function plannedDashcard(c){const vs=clone(c.visualization_settings??{}),out=rename(c.card_id,vs);
 if(TITLES[c.card_id]&&out['card.title']!==undefined)out['card.title']=TITLES[c.card_id];
 if(TITLES[c.card_id]&&out.visualization?.settings?.['card.title']!==undefined)out.visualization.settings['card.title']=TITLES[c.card_id];
 if(c.card_id===381&&out['card.description'])out['card.description']='Borrowers not overdue: received today (green) and still due (grey), whole baht.';
 if(c.card_id===380&&out['card.title']){out['card.title']='Gross profit · of projection ฿';out['card.description']='Gross profit this month (green) and the rest of the projected month (grey), whole baht.';}
 if(c.card_id===null&&TEXTS[out.text]){const t=TEXTS[out.text];out.text=t;if(out.virtual_card?.visualization_settings?.text)out.virtual_card.visualization_settings.text=t;}
 return JSON.parse(JSON.stringify(out).split('period=past30days').join('period='+PERIOD_DEFAULT));}
const plannedParameters=ps=>ps.map(p=>p.id==='period'?{...p,default:PERIOD_DEFAULT}:p);
const DASHCARD=['id','card_id','dashboard_tab_id','row','col','size_x','size_y','series','parameter_mappings','visualization_settings','action_id','inline_parameters'];
const shape=c=>Object.fromEntries(DASHCARD.map(k=>[k,k==='series'?(c.series??[]).map(s=>s.id):c[k]??null]));
const sameSql=(c,sql)=>nativeOf(c)===sql;
const plannedSql=c=>EDITS[c.id]||REPLACE[c.id]?editSql(c.id,nativeOf(c)):nativeOf(c);
async function baselineCards(){return new Map(load('cards').map(c=>[c.id,c]));}

async function prepare(){assert(!fs.existsSync(file('cards')),'A baseline exists: '+priv);
 const cards=await pool(ids,get);for(const c of cards){assert(!c.archived,'archived #'+c.id);planned(c);}
 const d=await api('GET','dashboard/'+DASHBOARD);
 for(const id of Object.keys(TITLES).map(Number))assert(d.dashcards.some(c=>c.card_id===id&&JSON.stringify(plannedDashcard(c))!==JSON.stringify(c.visualization_settings)),'no title to change for #'+id);
 save('cards',cards);save('dashboard',d);console.log('Baseline saved:',cards.length,'cards and dashboard',DASHBOARD);}

async function trial(only){const cache=new Map();const raw=id=>cache.get(id)??(cache.set(id,get(id)),cache.get(id));
 const expand=async(s,after)=>{s=s.replace(/\[\[[\s\S]*?\]\]/g,'').replace(/;\s*$/,'');
  for(const m of new Set([...s.matchAll(/\{\{#\d+[^}]*\}\}/g)].map(x=>x[0]))){const id=+m.match(/#(\d+)/)[1],c=await raw(id);s=s.split(m).join('('+await expand(after&&EDITS[id]?editSql(id,nativeOf(c)):nativeOf(c),after)+')');}return s;};
 const one=async(id,after)=>{const c=await raw(id),base=after&&(EDITS[id]||REPLACE[id])?editSql(id,nativeOf(c)??''):nativeOf(c);if(!base)return 'builder question';if(/snippet:/.test(base))return 'uses a snippet';
  const r=await api('POST','dataset',{database:2,type:'native',native:{query:await expand(base,after)}});return r.status==='completed'?JSON.stringify(r.data.rows.slice(0,r.data.rows.length>30?1:30)).slice(0,900):'ERROR '+String(r.error).slice(0,240);};
 const list=only.length?only:ids.filter(i=>EDITS[i]||REPLACE[i]);
 for(const line of await pool(list,async id=>`#${id}\n  before ${await one(id,false)}\n  after  ${await one(id,true)}`,4))console.log(line);}

async function apply(){const base=await baselineCards(),live=await pool(ids,get);
 for(const c of live){const b=base.get(c.id);assert(!c.archived&&(sameSql(c,nativeOf(b))||sameSql(c,plannedSql(b))),`#${c.id} changed since the baseline`);
  if(nativeOf(b)===undefined&&!REPLACE[c.id])assert.deepEqual(c.dataset_query,b.dataset_query,`#${c.id} changed since the baseline`);}
 const probe=await api('POST','dataset',{database:2,type:'native',native:{query:'SELECT free_cash,owed_to_cash_holders,pending_rebates,unpaid_expenses FROM public.reporting_forecast_context_v1 LIMIT 0'}});
 assert.equal(probe.status,'completed','V176 is not on the reporting source: apply it to PROD first');
 // Models first, in dependency order, so no card reads a column that is not there yet.
 for(const id of [71,72,73,77,...ids.filter(i=>![71,72,73,77].includes(i))]){const c=live.find(x=>x.id===id),b=base.get(id),body=planned(b);
  if((body.dataset_query?sameSql(c,plannedSql(b)):true)&&(body.name===undefined||c.name===body.name))continue;
  await api('PUT','card/'+id,body);console.log('card',id);}
 const d=await api('GET','dashboard/'+DASHBOARD),bd=load('dashboard'),byId=new Map(bd.dashcards.map(c=>[c.id,c]));
 assert.equal(d.dashcards.length,bd.dashcards.length,'dashboard changed since the baseline');
 for(const c of d.dashcards){const b=byId.get(c.id);assert(b,'dashcard changed '+c.id);const s=shape(c),x=shape(b);
  try{assert.deepEqual(s,x);}catch{assert.deepEqual(s,{...x,visualization_settings:plannedDashcard(b)},'dashcard changed '+c.id);}}
 await api('PUT','dashboard/'+DASHBOARD,{parameters:plannedParameters(bd.parameters),tabs:d.tabs.map(t=>({id:t.id,name:t.name,position:t.position})),
  dashcards:bd.dashcards.map(c=>({...shape(c),series:c.series??[],visualization_settings:plannedDashcard(c)}))});
 console.log('dashboard',DASHBOARD);}

async function verify(){const base=await baselineCards(),live=await pool(ids,get);let bad=0;const fail=m=>{bad++;console.log('FAIL',m);};
 for(const c of live){const b=base.get(c.id),p=planned(b);if(!sameSql(c,plannedSql(b)))fail('query #'+c.id);if(c.name!==(p.name??b.name))fail('name #'+c.id);
  if(c.collection_id!==b.collection_id||c.display!==b.display||c.type!==b.type)fail('placement #'+c.id);}
 const d=await api('GET','dashboard/'+DASHBOARD),bd=load('dashboard');
 try{assert.deepEqual(d.parameters,plannedParameters(bd.parameters));assert.deepEqual(d.tabs.map(t=>[t.id,t.name,t.position]),bd.tabs.map(t=>[t.id,t.name,t.position]));}catch{fail('filters or tabs');}
 const now=new Map(d.dashcards.map(c=>[c.id,c]));if(now.size!==bd.dashcards.length)fail('dashcard count');
 for(const b of bd.dashcards){try{assert.deepEqual(shape(now.get(b.id)??{}),{...shape(b),visualization_settings:plannedDashcard(b)});}catch{fail('dashcard '+b.id+' card '+b.card_id);}}
 const defaults=new Map(d.parameters.map(p=>[p.id,p]));
 const cards=d.dashcards.filter(c=>c.card_id);let ok=0;
 await pool(cards,async c=>{const parameters=(c.parameter_mappings??[]).filter(m=>defaults.get(m.parameter_id)?.default!=null).map(m=>({id:m.parameter_id,type:defaults.get(m.parameter_id).type,target:m.target,value:defaults.get(m.parameter_id).default}));
  try{const r=await api('POST',`dashboard/${DASHBOARD}/dashcard/${c.id}/card/${c.card_id}/query`,{parameters});if(r.status!=='completed'||r.error)fail(`card ${c.card_id} answers: ${String(r.error).slice(0,160)}`);else ok++;}catch(e){fail(`card ${c.card_id}: ${e.message}`);}},5);
 console.log(`${ok} of ${cards.length} dashboard cards answer; ${bad} problem(s)`);if(bad)process.exitCode=1;}

async function rollback(){const base=await baselineCards(),bd=load('dashboard');
 for(const id of [...ids.filter(i=>![71,72,73,77].includes(i)),77,73,72,71]){const b=base.get(id);await api('PUT','card/'+id,{dataset_query:b.dataset_query,name:b.name,visualization_settings:b.visualization_settings});}
 await api('PUT','dashboard/'+DASHBOARD,{parameters:bd.parameters,tabs:bd.tabs.map(t=>({id:t.id,name:t.name,position:t.position})),dashcards:bd.dashcards.map(c=>({...shape(c),series:c.series??[]}))});console.log('Baseline restored');}

const args=process.argv.slice(2),mode=args[0];
if(mode){await assertSource();
 if(mode==='--prepare')await prepare();else if(mode==='--trial')await trial(args.slice(1).map(Number));else if(mode==='--apply')await apply();
 else if(mode==='--verify')await verify();else if(mode==='--rollback')await rollback();else throw Error('Use --prepare, --trial, --apply, --verify or --rollback');}
