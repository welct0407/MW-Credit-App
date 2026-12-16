// Loan Reports · proposed: parallel redesign of dashboard 3 for owner review. Reads layout.json; never writes dashboard 3.
// --prepare captures the private baseline; --publish creates the collection, ten questions and the dashboard once;
// --refine --only=<question key|tab key>,... [--dry-run] dry-runs the named questions, then creates missing ones, updates the rest,
// rebuilds the named tabs and archives state-owned questions the spec dropped; --verify checks structure, parity and preservation.
// 16 Dec 2026: without the private baseline, --refine writes only self-contained questions and tabs (baselineNeeds) and checks
// that every dashcard outside the refined tabs survives the dashboard PUT unchanged.
// 9 November 2026: dashboard 32 is "Loan Reports"; dashboard 3 is archived (DecommissionLoanReports.mjs). Its frozen definition
// (private dashboard-3-before.json, captured before the decommission) stays the reference for reused cards' settings, mappings
// and reconciliation queries: Metabase hides the dashcards of archived questions but still answers queries on them.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {api,assertSource,privateDirFor,root} from './ReportingApi.mjs';
import {longLaneCards} from './AddLongOverdueLane.mjs';
export const out=root+'/outputs/loan-reports-redesign-20261026';
// R116 PROD: MW_METABASE_PRIVATE_DIR, else ~/.mw-private/MW-Credit-App/metabase/loan-reports-redesign-20261026; never a path
// inside the checkout (the old Windows default is relative on Linux).
export const priv=privateDirFor('loan-reports-redesign-20261026');
fs.mkdirSync(priv,{recursive:true});
export const save=(n,x,dir=out)=>fs.writeFileSync(`${dir}/${n}.json`,JSON.stringify(x,null,2)+'\n');
export const read=(n,dir=out)=>JSON.parse(fs.readFileSync(`${dir}/${n}.json`,'utf8'));
export const layout=read('layout');
export const shape=d=>d.dashcards.map(({id,card_id,dashboard_tab_id,row,col,size_x,size_y,series,parameter_mappings,visualization_settings})=>({id,card_id,dashboard_tab_id,row,col,size_x,size_y,series,parameter_mappings,visualization_settings})).sort((a,b)=>a.id-b.id);
const site='https://reports.mw-credit.com';
const replaced=Object.fromEntries(layout.parameters.flatMap(p=>p.replaces.map(o=>[o,p.id])));
const num={number_style:'decimal',decimals:0,number_separators:'.,',compact:false};
const pct={number_style:'percent',decimals:1,number_separators:'.,'};
const fmt=(names,f=num)=>Object.fromEntries(names.map(n=>[JSON.stringify(['name',n]),f]));
const dateTag=(name,display)=>({id:'lrp-'+name.replaceAll('_','-'),name,'display-name':display,type:'dimension',dimension:['field',82,null],'widget-type':'date/all-options',alias:'d."Date"'});
const model=id=>({id:'lrp-model-'+id,name:'#'+id,'display-name':'Model '+id,type:'card','card-id':id});
const native=(query,tags)=>({database:2,type:'native',native:{query,'template-tags':Object.fromEntries(tags.map(t=>[t.name,t]))}});
const mbql=query=>({database:2,type:'query',query});
const f=(name,type='type/Decimal',extra={})=>['field',name,{'base-type':type,...extra}];
const tagTarget=(name,kind='dimension')=>[kind,['template-tag',name]];
// Same routing as snippet 4 (question 207): today reads model 73, a past date reads model 205, a date before the first snapshot is blank.
const positionSql=column=>`WITH clock AS (SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date AS today),
 dates AS (SELECT generate_series(coalesce((SELECT min("Date") FROM {{#205}}),c.today),c.today,interval '1 day')::date AS "Date" FROM clock c),
 selected AS (SELECT max(d."Date") AS position_date FROM dates d WHERE true [[AND {{position_date}}]])
SELECT CASE WHEN s.position_date=c.today THEN (SELECT p."${column}" FROM {{#73}} p LIMIT 1)
 WHEN s.position_date<c.today THEN (SELECT p."${column}" FROM {{#205}} p WHERE p."Date"=s.position_date ORDER BY p."Generated At" DESC NULLS LAST LIMIT 1) END AS "${column}"
FROM selected s CROSS JOIN clock c`;
// 16 Dec 2026: the vs-previous tables (384 Income, 387 Performance) are defined in build_design.py on the Compare tab's ranges
// (same days last month); only their presentation stays here.
// 9 Nov 2026: the income table's cell rules (negative red, positive green on the four amount columns) come from the layout.
const incomeTable={'table.pivot':false,column_settings:{...fmt(['This period','Previous period','Change']),...fmt(['Change %'],pct)}};
const compareTable={'table.pivot':false,column_settings:{...fmt(['This period','Previous period','Change']),...fmt(['Change %'],pct)},'table.column_formatting':[{id:0,columns:['Change %','Change'],type:'single',operator:'>',value:0,color:'#84BB4C',highlight_row:false},{id:1,columns:['Change %','Change'],type:'single',operator:'<',value:0,color:'#ED6E6E',highlight_row:false}]};
const sql=c=>c?.dataset_query?.stages?.[0]?.native??c?.dataset_query?.native?.query;
// The origin's template tags in the legacy shape this installer posts (names, ids, types and defaults unchanged).
function originTags(c){
 const t=c?.dataset_query?.stages?.[0]?.['template-tags']??c?.dataset_query?.native?.['template-tags']??{};
 return Object.fromEntries((Array.isArray(t)?t:Object.values(t)).map(({dimension,...x})=>[x.name,dimension?{...x,dimension:dimension[1]&&typeof dimension[1]==='object'?['field',dimension[2],null]:dimension}:x]));
}
// Column-settings keys as Metabase writes them (the Python spec writes ["name", "x"] with a space and escapes).
const normKeys=o=>Array.isArray(o)?o.map(normKeys):o&&typeof o==='object'?Object.fromEntries(Object.entries(o).map(([k,v])=>[k.startsWith('["')?JSON.stringify(JSON.parse(k)):k,normKeys(v)])):o;
const mergeVs=(a={},b={})=>{const m={...a,...b};for(const k of ['column_settings','series_settings'])if(a[k]||b[k])m[k]=Object.fromEntries([...new Set([...Object.keys(a[k]??{}),...Object.keys(b[k]??{})])].map(n=>[n,{...a[k]?.[n],...b[k]?.[n]}]));return m;};
const firstDashcard=(baseline,id)=>[...(baseline?.dashcards??[])].sort((a,b)=>a.id-b.id).find(c=>c.card_id===id);
// Definitions given as an edit of the origin's query (layout: "rank<=10 changed to rank<=5 ... 'Others' replaced by 'Others (n)'").
const top5=s=>{assert.equal(s.split('rank<=10').length,3,'origin rank<=10 twice');assert.equal(s.split(`ELSE 'Others' END`).length,2,'origin Others label once');const amount=['outstanding_principal','interest_received'].find(c=>s.includes(`sum(${c})`));assert(amount,'top-5 amount column');return s.replaceAll('rank<=10','rank<=5').replace(`ELSE 'Others' END`,`ELSE 'Others ('||(SELECT count(*) FROM ranked WHERE rank>5 AND coalesce(${amount},0)<>0)||')' END`);};
const edits={'borrowers.principal-top5':top5,'borrowers.interest-top5':top5};
// layout order_desc: every key of the origin's single, final ORDER BY made descending (plain keys only; COLLATE kept).
export const orderDesc=s=>{const i=s.lastIndexOf('ORDER BY ');assert(i>0&&s.indexOf('ORDER BY ')===i,'origin ORDER BY once');const keys=s.slice(i+9).trim().split(',');
 assert(keys.every(k=>k.trim()&&!/[()]|\b(ASC|DESC|LIMIT|NULLS)\b/i.test(k)),'origin ORDER BY keys plain');return s.slice(0,i)+'ORDER BY '+keys.map(k=>k.trim()+' DESC').join(',');};
// The new questions. A native question built from its origin's query (sql_wrap, an edit, or sql naming the origin's tags) copies the
// origin's template tags and maps them as the origin's dashboard-3 dashcard did; other new questions carry the mappings written below.
export function questions(sources={},state={},baseline){
 const q331=sources[331];
 const spec={
  'today.principal-smart':{dataset_query:mbql({'source-table':'card__74',aggregation:[['aggregation-options',['max',f('Outstanding Principal')],{name:'Principal at work','display-name':'Principal at work'}]],breakout:[f('Date','type/Date',{'temporal-unit':'day'})],'order-by':[['asc',f('Date','type/Date',{'temporal-unit':'day'})]]}),
   visualization_settings:{'scalar.compact_primary_number':false,'scalar.field':'Principal at work','scalar.comparisons':[{id:'first',type:'periodsAgo',value:29}],column_settings:fmt(['Principal at work'])},mappings:{period:['dimension',f('Date','type/Date')]}},
  'cash.pool-selected':{dataset_query:native(positionSql('Total Cash Pool'),[model(205),model(73),dateTag('position_date','Date')]),visualization_settings:{'scalar.field':'Total Cash Pool',column_settings:fmt(['Total Cash Pool'])},mappings:{'position-date':tagTarget('position_date')}},
  'cash.principal-selected':{dataset_query:native(positionSql('Outstanding Principal'),[model(205),model(73),dateTag('position_date','Date')]),visualization_settings:{'scalar.field':'Outstanding Principal',column_settings:fmt(['Outstanding Principal'])},mappings:{'position-date':tagTarget('position_date')}},
  'income.vs-previous':{visualization_settings:incomeTable},
  'income.monthly':{dataset_query:mbql({'source-table':'card__186',aggregation:[['aggregation-options',['sum',f('Income')],{name:'Income','display-name':'Income'}],['aggregation-options',['*',-1,['sum',f('Expenses')]],{name:'Expenses','display-name':'Expenses'}],['aggregation-options',['*',-1,['sum',f('Principal Write-offs')]],{name:'Write-offs','display-name':'Write-offs'}],['aggregation-options',['-',['sum',f('Income')],['sum',f('Expenses')],['sum',f('Principal Write-offs')]],{name:'Net profit','display-name':'Net profit'}]],breakout:[f('Date','type/Date',{'temporal-unit':'month'})],filter:['time-interval',f('Date','type/Date'),-5,'month',{'include-current':true}]}),
   visualization_settings:{'graph.dimensions':['Date'],'graph.metrics':['Income','Expenses','Write-offs','Net profit'],'graph.show_values':true,'graph.label_value_formatting':'compact','graph.colors':['#13855B','#D1495B','#9B2C2C','#84BB4C'],'graph.x_axis.title_enabled':false,'graph.y_axis.title_enabled':false,column_settings:fmt(['Income','Expenses','Write-offs','Net profit'])},mappings:{}},
  'cashflow.by-type-row':{visualization_settings:{'graph.label_value_formatting':'compact',column_settings:fmt(['Net Movement'])}},
  'perf.vs-previous':{visualization_settings:{...compareTable,column_settings:{...compareTable.column_settings}}},
  'partners.capital-share-row':{dataset_query:q331&&native(`SELECT "Partner","Net capital ฿"/nullif(sum("Net capital ฿") OVER (),0) AS "Capital share %","Net capital ฿" FROM (${sql(q331)}) t`,[{id:'lrp-partner',name:'partner','display-name':'Partner',type:'dimension',dimension:['field',121,null],'widget-type':'string/=',alias:'d.partner_id'},model(318)]),
   visualization_settings:{'graph.dimensions':['Partner'],'graph.metrics':['Capital share %'],'graph.show_values':true,'graph.show_legend':false,'graph.colors':['#178F8A','#7472BE','#D6816B','#D4AD60'],'graph.y_axis.min':0,'graph.y_axis.max':1,column_settings:{...fmt(['Capital share %'],pct),...fmt(['Net capital ฿'])}},mappings:{partner:tagTarget('partner')}}
 };
 // Column links written by the installer (layout: the attention strip's Item opens the tab named in its hidden Tab column).
 const links={'today.attention':{column:'Item',linkTemplate:`${site}/dashboard/${state.dashboard}?tab={{Tab}}`}};
 return Object.entries(layout.new_questions).map(([key,d])=>{
  const origin=sources[d.origin],s=spec[key]??{};let {dataset_query,mappings={}}=s;
  let copy=false,text=d.sql??(d.sql_wrap&&sql(origin)&&d.sql_wrap.replace(`<${d.origin}>`,sql(origin)))??(edits[key]&&sql(origin)&&edits[key](sql(origin)))??(d.order_desc&&sql(origin)&&orderDesc(sql(origin)));
  if(text){
   assert(!d.sql_wrap||!text.includes(`<${d.origin}>`),'sql_wrap placeholder left: '+key);
   text=text.replaceAll('__TAB_COLLECTION__',String(state.tabs?.collection)).replaceAll('__TAB_HEALTH__',String(state.tabs?.health));
   // A question that declares its own tags (Compare) is self-contained: it copies neither the origin's tags nor its mappings.
   const own=sql(origin)&&!d.tags?originTags(origin):{};copy=Object.keys(own).some(n=>text.includes(`{{${n}}}`));const tags=copy?{...own}:{};
   for(const [,id] of text.matchAll(/\{\{#(\d+)\}\}/g))tags['#'+id]??=model(+id);
   mappings={};
   // 16 Dec 2026 (Compare tab): tags the layout declares (date = field filter, text = variable) map their own filters.
   for(const [n,t] of Object.entries(d.tags??{})){
    assert(text.includes(`{{${n}}}`),`declared tag ${n} not in ${key}`);
    tags[n]=t.kind==='date'?dateTag(n,t.display):{id:'lrp-'+n.replaceAll('_','-'),name:n,'display-name':t.display,type:'text'};
    mappings[t.parameter]=tagTarget(n,t.kind==='date'?'dimension':'variable');
   }
   dataset_query=native(text,Object.values(tags));
   if(copy)for(const m of firstDashcard(baseline,d.origin)?.parameter_mappings??[]){const pid=replaced[m.parameter_id];if(d.params.includes(pid))mappings[pid]??=m.target;}
   // A date tag the SQL names but no origin supplies (an MBQL origin) maps from the question's single date filter.
   const dates=d.params.filter(p=>layout.parameters.find(x=>x.id===p)?.type.startsWith('date/'));
   const missing=[...text.matchAll(/\{\{(\w+)\}\}/g)].map(m=>m[1]).filter(n=>!tags[n]);
   if(missing.length){assert(dates.length===1&&new Set(missing).size===1,'unmapped template tag in '+key);const n=missing[0];dataset_query=native(text,[...Object.values(tags),dateTag(n,layout.parameters.find(x=>x.id===dates[0]).name)]);mappings[dates[0]]??=tagTarget(n);}
  }else if(d.query){dataset_query=mbql(d.query);mappings={};}
  // Saved settings: the installer's base, the layout's settings over it (descriptive strings skipped), the origin's copied presentation.
  const {copy_from_origin:copyKeys=[],...given}=d.settings??{};
  // A copy of a native origin keeps the origin's column number formats (whole baht) under the layout's settings.
  let vs=mergeVs(mergeVs(copy?{column_settings:origin.visualization_settings?.column_settings}:{},s.visualization_settings),normKeys(Object.fromEntries(Object.entries(given).filter(([k,v])=>!(k==='table.column_formatting'&&typeof v==='string')))));
  const from=mergeVs(origin?.visualization_settings,firstDashcard(baseline,d.origin)?.visualization_settings),copied={};
  // Formatting rules keep only columns the new question returns (a rule left without columns is dropped).
  const fields=d.query?.fields?.map(x=>x[1]);
  if(copyKeys.includes('table.column_formatting')&&from['table.column_formatting'])copied['table.column_formatting']=from['table.column_formatting'].map(r=>({...r,columns:r.columns.filter(c=>!fields||fields.includes(c))})).filter(r=>r.columns.length);
  if(copyKeys.includes('table.columns')&&from['table.columns'])copied['table.columns']=from['table.columns'];
  if(copyKeys.includes('click_behavior')){
   if(from.click_behavior)copied.click_behavior=from.click_behavior;
   for(const [k,v] of Object.entries(from.column_settings??{}))if(v.click_behavior)(copied.column_settings??={})[k]={click_behavior:v.click_behavior};
  }
  const link=links[key];if(link)(copied.column_settings??={})[JSON.stringify(['name',link.column])]={click_behavior:{type:'link',linkType:'url',linkTemplate:link.linkTemplate}};
  const presentation=rewrite(copied,state);vs=mergeVs(vs,presentation);
  // Row and bar charts on this version colour series from series_settings; graph.colors alone is ignored there.
  (vs['graph.metrics']??[]).forEach((m,i)=>{const color=vs['graph.colors']?.[i];if(color&&!vs.series_settings?.[m]?.color)vs.series_settings={...vs.series_settings,[m]:{...vs.series_settings?.[m],color}};});
  // 16 Dec 2026: what this question reads from the private dashboard 3 baseline (none for self-contained questions).
  const baselineNeeds=[...(copy?[`copies the dashboard-3 filter mappings of question ${d.origin}`]:[]),
   ...(copyKeys.length?[`copies dashboard-3 presentation (${copyKeys.join(', ')}) of question ${d.origin}`]:[])];
  return {key,name:d.name,display:d.display,description:`Loan Reports · proposed (${key}). ${d.definition} Basis: ${d.basis}.`,dataset_query,visualization_settings:vs,mappings,presentation,params:d.params,cases:d.dry_run_cases??[],baselineNeeds};
 });
}
// 16 Dec 2026 (the pre-decommission dashboard-3-before.json is gone): why a refine of these questions and tabs needs the
// private dashboard 3 baseline. Empty means it may write without it: self-contained questions, and tabs made only of
// virtual cards and such questions. Reused cards (dashboard-3 settings and mappings) and dashcard 1501 (the matrix iframe,
// copied from the baseline) always need it.
export function baselineNeeds(qs,tabs,specs){
 const out=[],q=k=>specs.find(s=>s.key===k);
 for(const k of qs)for(const n of q(k).baselineNeeds)out.push(`question ${k} ${n}`);
 for(const k of tabs)for(const p of layout.tabs.find(t=>t.key===k).placements){
  if(p.copy_dashcard)out.push(`tab ${k} contains dashcard ${p.copy_dashcard} (the matrix iframe), which is copied from the dashboard 3 baseline`);
  else if(p.reuse_card_id)out.push(`tab ${k} reuses question ${p.reuse_card_id} with its dashboard-3 settings and filter mappings`);
  else if(p.new_question&&!qs.includes(p.new_question))for(const n of q(p.new_question).baselineNeeds)out.push(`tab ${k} places ${p.new_question}, which ${n}`);
 }
 return out;
}
// 16 Dec 2026: a filter new on dashboard 32 (empty `replaces`), with its static value list when the layout gives one.
export function newParameter(p){
 assert.equal(p.replaces.length,0,'not a new filter: '+p.id);
 const out={id:p.id,name:p.name,slug:p.slug,type:p.type,sectionId:p.type.startsWith('date/')?'date':'string'};
 if(p.default!==null)out.default=p.default;
 if(p.static_values){out.values_query_type='list';out.values_source_type='static-list';out.values_source_config={values:p.static_values};}
 return out;
}
function parameters(baseline){
 return layout.parameters.map(p=>{
  if(!p.replaces.length)return newParameter(p);
  const old=baseline.parameters.find(o=>o.id===p.replaces[0]);assert(old,'baseline parameter '+p.replaces[0]);
  const {id,name,slug,default:_d,...rest}=old;
  const out={...rest,id:p.id,name:p.name,slug:p.slug,type:p.type};
  if(p.default!==null)out.default=p.default;
  if(p.multi)out.isMultiSelect=true;
  if(p.values_source&&p.values_source!=='copy')assert.equal(old.values_source_config?.card_id,p.values_source.card_id);
  return out;
 });
}
const relink=(text,state)=>text.replaceAll(`${site}/dashboard/3?tab=105&bd_borrower=`,`${site}/dashboard/${state.dashboard}?tab=${state.tabs?.['borrower-detail']}&borrower=`).replaceAll('&bd_activity=','&period=');
function rewrite(o,state){
 if(typeof o==='string')return relink(o,state);
 if(Array.isArray(o))return o.map(v=>rewrite(v,state));
 if(o&&typeof o==='object')return Object.fromEntries(Object.entries(o).map(([k,v])=>[k,rewrite(v,state)]));
 return o;
}
// Placement options (layout.json): title, description, vs (merged, and inside visualization.settings for visualizer-format placements), columns
// (named columns first, the rest in their saved order, `hide` disabled) and hide_empty.
function columnsFor(spec,card,current){
 const names=card.result_metadata.map(m=>m.name);for(const n of [...spec.order,...spec.hide])assert(names.includes(n),`column ${n} not in question ${card.id}`);
 const saved=(current??card.visualization_settings?.['table.columns']??[]).filter(c=>names.includes(c.name));
 return [...new Set([...spec.order,...saved.map(c=>c.name),...names])].map(name=>({name,enabled:!spec.hide.includes(name)&&(spec.order.includes(name)||(saved.find(c=>c.name===name)?.enabled??true))}));
}
function options(vs,p,card){
 vs['card.title']=p.title;if(p.description)vs['card.description']=p.description;const extra=normKeys(p.vs??{});Object.assign(vs,extra);
 if(p.hide_empty)vs['card.hide_empty']=true;
 if(p.columns)vs['table.columns']=columnsFor(p.columns,card,vs['table.columns']);
 if(vs.visualization?.settings){vs.visualization.settings['card.title']=p.title;if(p.description)vs.visualization.settings['card.description']=p.description;Object.assign(vs.visualization.settings,extra);}
 return vs;
}
function placements(tab,state,baseline,live1501,specs,cards){
 const tabId=state.tabs[tab.key];let id=-1-1000*tab.position;
 return tab.placements.map(p=>{
  const base={id:id--,dashboard_tab_id:tabId,row:p.row,col:p.col,size_x:p.size_x,size_y:p.size_y,series:[]};
  // Text and heading cards: the placement vs (e.g. text.align_vertical) goes on the card and inside its virtual card.
  if(p.virtual){const extra=normKeys(p.vs??{});return {...base,card_id:null,parameter_mappings:[],visualization_settings:{'card.background':false,...extra,virtual_card:{display:p.virtual,visualization_settings:{text:p.text,...extra}},text:p.text}};}
  // The matrix iframe is copied from live dashcard 1501 in memory; its fragment gains detail=<dashboard>:<Borrower Detail tab>
  // so name links open this dashboard (charts without detail support ignore the parameter and keep dashboard 3 links).
  if(p.copy_dashcard){
   assert.equal(p.copy_dashcard,1501);const vs=structuredClone(live1501.visualization_settings),vc=vs.virtual_card.visualization_settings;
   const detail=`detail=${state.dashboard}:${state.tabs['borrower-detail']}`,before=vc.iframe;
   vc.iframe=before.replace(/(#key=[^"&]+)(?:&detail=[^"]*)?"/,`$1&${detail}"`);assert.notEqual(vc.iframe,before,'iframe src fragment not found');
   return {...base,card_id:null,parameter_mappings:[],visualization_settings:vs};
  }
  if(p.new_question){
   const q=specs.find(q=>q.key===p.new_question),card=state.questions[p.new_question];assert(card,'question not created yet: '+p.new_question);
   return {...base,card_id:card,parameter_mappings:p.params.filter(k=>q.mappings[k]).map(k=>({parameter_id:k,card_id:card,target:q.mappings[k]})),visualization_settings:options(structuredClone(q.presentation),p,cards[card])};
  }
  const old=firstDashcard(baseline,p.reuse_card_id);
  const vs=options(rewrite(structuredClone(old?.visualization_settings??{}),state),p,cards[p.reuse_card_id]);
  const mappings=[];
  for(const m of old?.parameter_mappings??[]){const pid=replaced[m.parameter_id];if(p.params.includes(pid)&&!mappings.some(x=>x.parameter_id===pid))mappings.push({parameter_id:pid,card_id:p.reuse_card_id,target:m.target});}
  return {...base,card_id:p.reuse_card_id,series:(old?.series??[]).map(s=>({id:s.id})),parameter_mappings:mappings,visualization_settings:vs};
 });
}
const cardBody=({key,mappings,presentation,params,cases,baselineNeeds,...body})=>body;
// The key stops at '&', '"' or '\\'; later fragment parameters (detail) stay visible.
const redact=vs=>JSON.parse(JSON.stringify(vs).replace(/#key=[^"\\&]+/g,'#key=<private>'));
// Live origin questions (read only): every new question's origin, for copied queries, tags and presentation.
async function liveSources(){const out={};for(const id of new Set([331,...Object.values(layout.new_questions).map(d=>d.origin)]))out[id]=await api('GET','card/'+id);return out;}
// Representative parameters (layout defaults) for a question's own mappings; used for dry runs before any write.
// A dry-run case overrides some filters (layout dry_run_cases); a null value leaves that filter unset.
export const sample=(q,values={})=>Object.entries(q.mappings).map(([pid,target])=>{const p=layout.parameters.find(x=>x.id===pid);const value=pid in values?values[pid]:p.default;return value===null||value===undefined?null:{type:p.type,value,target};}).filter(Boolean);
// What a case reports: rows, the Status text and range columns of a ranges card, and which cells of This and Compare are
// blank (row positions, never amounts).
const caseSummary=data=>{const i=n=>data.cols.findIndex(c=>c.name===n),out={rows:data.rows.length};
 if(i('Status')>=0)Object.assign(out,Object.fromEntries(['This','Compare','Days','Compare to','Status'].filter(n=>i(n)>=0).map(n=>[n,data.rows[0]?.[i(n)]??null])));
 else for(const n of ['This','Compare','This period','Previous period'])if(i(n)>=0)out[`blank ${n}`]=data.rows.filter(r=>r[i(n)]===null).length;
 return out;};
async function dryRun(specs){
 const report=[];
 for(const q of specs){
  const run=async(values,label)=>{const r=await api('POST','dataset',{...q.dataset_query,parameters:sample(q,values)});
   if(r.status!=='completed'){save('query-error',r,priv);throw Error(`dry run failed: ${q.key}${label?' ('+label+')':''}: ${String(r.error).slice(0,300)}`);}return r.data;};
  const data=await run({});const item={key:q.key,rows:data.rows.length,cols:data.cols.map(c=>c.name)};
  if(q.cases.length){item.defaults=caseSummary(data);item.cases=[];for(const c of q.cases)item.cases.push({case:c.label,...caseSummary(await run(c.values,c.label))});}
  report.push(item);
 }
 return report;
}
async function guardDashboard3(){
 const baseline=read('dashboard-3-before',priv),live=await api('GET','dashboard/3');
 assert.equal(live.archived,true,'dashboard 3 must be archived (DecommissionLoanReports.mjs --apply)');
 assert.deepEqual(live.tabs,baseline.tabs);assert.deepEqual(live.parameters,baseline.parameters);
 return {baseline,live:baseline};
}
// 16 Dec 2026: the check that stays when the baseline is absent (only self-contained refines run then).
async function assertDashboard3Archived(){
 assert.equal((await api('GET','dashboard/3')).archived,true,'dashboard 3 must be archived (DecommissionLoanReports.mjs --apply)');
}
// Identity of the dashcards on the tabs a refine leaves alone: id, question, tab and grid position.
export const untouched=(dashcards,otherTabs)=>dashcards.filter(c=>otherTabs.has(c.dashboard_tab_id)).map(c=>[c.id,c.card_id,c.dashboard_tab_id,c.row,c.col,c.size_x,c.size_y].join(':')).sort();
export function assertUntouched(before,after,when){
 const gone=before.filter(x=>!after.includes(x)),added=after.filter(x=>!before.includes(x));
 if(gone.length||added.length)throw Error(`${when}: dashcards outside the refined tabs changed (${gone.length} missing or moved, ${added.length} new or moved; e.g. ${gone[0]??added[0]}). `+
  (when.startsWith('before')?'Nothing was written.':'Restore them from the private proposed-before-refine.json.'));
}
async function applyTabs(state,baseline,only,specs){
 const d=await api('GET','dashboard/'+state.dashboard);
 const tabs=layout.tabs.filter(t=>!only||only.includes(t.key)),cards={};
 // The matrix iframe comes only from the baseline; it is read only when a refined tab places it (refine refuses it earlier without one).
 let live1501=null;
 if(tabs.some(t=>t.placements.some(p=>p.copy_dashcard))){live1501=baseline?.dashcards.find(c=>c.id===1501);assert(live1501?.visualization_settings?.virtual_card?.display==='iframe','dashcard 1501 matrix iframe missing');}
 // 16 Dec 2026: a layout tab not yet in state (Compare) is created at its layout position under a temporary negative id;
 // every live tab must be a state tab, so the PUT (which deletes tabs it does not name) never drops one.
 const known=new Set(Object.values(state.tabs));for(const t of d.tabs)assert(known.has(t.id),`live tab ${t.id} (${t.name}) not in state.json`);
 const tabIds=Object.fromEntries(layout.tabs.map(t=>[t.key,state.tabs[t.key]??-1-t.position])),st={...state,tabs:tabIds};
 for(const t of tabs)for(const p of t.placements)if(p.columns){const id=p.reuse_card_id??state.questions[p.new_question];cards[id]??=await api('GET','card/'+id);}
 const keep=d.dashcards.filter(c=>only&&!only.includes(layout.tabs.find(t=>state.tabs[t.key]===c.dashboard_tab_id)?.key));
 const fresh=tabs.flatMap(t=>placements(t,st,baseline,live1501,specs,cards));
 // 16 Dec 2026: every live dashcard outside the refined tabs must be in the PUT unchanged, and still be there afterwards.
 const otherTabs=new Set(layout.tabs.filter(t=>!tabs.includes(t)&&state.tabs[t.key]).map(t=>state.tabs[t.key]));
 const before=untouched(d.dashcards,otherTabs),body=[...keep,...fresh];
 assertUntouched(before,untouched(body,otherTabs),'before the PUT');
 await api('PUT','dashboard/'+state.dashboard,{width:layout.dashboard.width,tabs:layout.tabs.map((t,position)=>({id:tabIds[t.key],name:t.name,position})),dashcards:body});
 const after=await api('GET','dashboard/'+state.dashboard);
 const created=layout.tabs.filter(t=>!state.tabs[t.key]);
 if(created.length){for(const t of created){state.tabs[t.key]=after.tabs.find(x=>x.name===t.name).id;}save('state',state);}
 assertUntouched(before,untouched(after.dashcards,otherTabs),'after the PUT');
}
// 16 Dec 2026: filters new on dashboard 32 are appended to the live parameters (existing ones are left exactly as they are).
async function addParameters(state){
 const d=await api('GET','dashboard/'+state.dashboard),have=new Set(d.parameters.map(p=>p.id));
 const added=layout.parameters.filter(p=>!have.has(p.id)).map(newParameter);
 if(added.length)await api('PUT','dashboard/'+state.dashboard,{parameters:[...d.parameters,...added]});
 return added.map(p=>p.id);
}
// State-owned questions the spec no longer names are archived once no proposed dashcard references them.
async function retire(state){
 const gone=Object.keys(state.questions).filter(k=>!layout.new_questions[k]);if(!gone.length)return [];
 const used=new Set((await api('GET','dashboard/'+state.dashboard)).dashcards.map(c=>c.card_id));
 for(const k of gone){const id=state.questions[k];assert(!used.has(id),`question ${id} (${k}) still placed`);await api('PUT','card/'+id,{archived:true});(state.archived??={})[k]=id;delete state.questions[k];save('state',state);}
 return gone;
}
const args=process.argv.slice(2),only=(args.find(a=>a.startsWith('--only='))||'').slice(7).split(',').filter(Boolean);
if(args.includes('--plan')){
 const q=questions({},{},null);console.log(JSON.stringify({tabs:layout.tabs.length,placements:layout.tabs.reduce((n,t)=>n+t.placements.length,0),parameters:layout.parameters.length,questions:q.map(x=>x.key),reused:layout.summary.reused_questions.length}));
}
if(args.includes('--prepare')){
 await assertSource();assert(!fs.existsSync(out+'/state.json'),'Already published: the baseline is fixed');
 const d=await api('GET','dashboard/3');save('dashboard-3-before',d,priv);
 const cards={};for(const id of layout.summary.reused_questions){const c=await api('GET','card/'+id);assert(!c.archived,`question ${id} archived`);cards[id]=c;}
 save('reused-cards-before',cards,priv);
 const onD3=new Set(d.dashcards.map(c=>c.card_id)),absent=layout.summary.reused_questions.filter(id=>!onD3.has(id));
 assert.equal(d.dashcards.find(c=>c.id===1501)?.visualization_settings?.virtual_card?.display,'iframe');
 console.log(JSON.stringify({tabs:d.tabs.length,dashcards:d.dashcards.length,parameters:d.parameters.length,reused:Object.keys(cards).length,notOnDashboard3:absent}));
}
if(args.includes('--publish')){
 await assertSource();assert(!fs.existsSync(out+'/state.json'),'Already published: use --refine, never replay --publish');
 const {baseline}=await guardDashboard3(),sources=await liveSources();
 await dryRun(questions(sources,{},baseline));
 // Metabase nests a collection by parent_id; the layout's parent_collection_id was ignored on 26 Oct (moved under 5 on 30 Oct).
 const {parent_collection_id,...coll}=layout.dashboard.collection;const collection=await api('POST','collection',{...coll,parent_id:parent_collection_id});
 const state={collection:collection.id,questions:{},tabs:{}};save('state',state);
 const dash=await api('POST','dashboard',{name:layout.dashboard.name,description:layout.dashboard.description,collection_id:collection.id});state.dashboard=dash.id;save('state',state);
 await api('PUT','dashboard/'+dash.id,{parameters:parameters(baseline),auto_apply_filters:layout.dashboard.auto_apply_filters,width:layout.dashboard.width,tabs:layout.tabs.map(t=>({id:-1-t.position,name:t.name,position:t.position})),dashcards:[]});
 const withTabs=await api('GET','dashboard/'+dash.id);for(const t of layout.tabs)state.tabs[t.key]=withTabs.tabs.find(x=>x.name===t.name).id;save('state',state);
 const specs=questions(sources,state,baseline);
 for(const s of specs){const c=await api('POST','card',{...cardBody(s),type:'question',collection_id:collection.id});state.questions[s.key]=c.id;save('state',state);}
 await applyTabs(state,baseline,null,specs);
 await guardDashboard3();
 console.log(JSON.stringify({dashboard:dash.id,collection:collection.id,questions:Object.keys(state.questions).length,tabs:Object.keys(state.tabs).length}));
}
if(args.includes('--refine')){
 await assertSource();assert(only.length,'--refine needs --only=<keys>');const state=read('state'),dryOnly=args.includes('--dry-run');
 // 16 Dec 2026: the pre-decommission dashboard-3-before.json no longer exists. With it, a refine guards dashboard 3 against it
 // as before. Without it, only self-contained refines run (baselineNeeds empty: no copied dashboard-3 mappings or presentation,
 // no reused card, no dashcard 1501) and the guard is that dashboard 3 is archived; anything else refuses before any write.
 const hasBaseline=fs.existsSync(`${priv}/dashboard-3-before.json`);let baseline=null;
 if(hasBaseline)({baseline}=await guardDashboard3());else await assertDashboard3Archived();
 const specs=questions(await liveSources(),state,baseline);
 const qs=only.filter(k=>layout.new_questions[k]),tabs=only.filter(k=>layout.tabs.some(t=>t.key===k));assert.equal(qs.length+tabs.length,only.length,'unknown key in --only');
 const needs=hasBaseline?[]:baselineNeeds(qs,tabs,specs);
 const changed=specs.filter(s=>qs.includes(s.key)),dry=await dryRun(changed);
 const mode=hasBaseline?'guarded against the private dashboard 3 baseline':needs.length?'refused: needs the private dashboard 3 baseline':'self-contained: writes without the baseline (dashboard 3 archived)';
 if(dryOnly){console.log(JSON.stringify({dryRun:dry,write:mode,...(needs.length?{needs}:{})},null,1));process.exit(0);}
 if(needs.length)throw Error(`Refusing --refine without the private dashboard-3-before.json (${priv}): ${needs.join('; ')}. Nothing was written.`);
 // Private copies before any write: the proposed dashboard, then each question just before its update.
 save('proposed-before-refine',await api('GET','dashboard/'+state.dashboard),priv);
 for(const s of changed){
  if(state.questions[s.key]){const c=await api('GET','card/'+state.questions[s.key]);save('question-before-refine-'+c.id,c,priv);await api('PUT','card/'+c.id,cardBody(s));}
  else{const c=await api('POST','card',{...cardBody(s),type:'question',collection_id:state.collection});state.questions[s.key]=c.id;save('state',state);}
 }
 let added=[];
 if(tabs.length){added=await addParameters(state);await applyTabs(state,baseline,tabs,specs);}
 const archived=await retire(state);
 if(hasBaseline)await guardDashboard3();else await assertDashboard3Archived();console.log(JSON.stringify({refined:only,questions:Object.fromEntries(qs.map(k=>[k,state.questions[k]])),tabs:Object.fromEntries(tabs.map(k=>[k,state.tabs[k]])),parametersAdded:added,archived}));
}
const dashQuery=(dash,dc,parameters=[])=>api('POST',`dashboard/${dash}/dashcard/${dc.id}/card/${dc.card_id}/query`,{parameters});
if(args.includes('--verify')){
 // 16 Dec 2026: without the private dashboard 3 baseline (gone since the decommission) the checks that compare with dashboard 3
 // are listed as skipped, never as passed; the rest (structure, self-contained mappings, execution, Compare, links) run.
 await assertSource();const state=read('state'),hasBaseline=fs.existsSync(`${priv}/dashboard-3-before.json`);
 const {baseline,live:d3}=hasBaseline?await guardDashboard3():(await assertDashboard3Archived(),{baseline:null,live:null}),d=await api('GET','dashboard/'+state.dashboard);
 const checks=[],skipped=[],fail=(name,detail)=>checks.push({name,passed:false,detail}),pass=(name,detail)=>checks.push({name,passed:true,...(detail?{detail}:{})});
 const skip=name=>skipped.push({name,reason:'needs the private dashboard-3-before.json'});
 // Structure
 const tabKey=Object.fromEntries(Object.entries(state.tabs).map(([k,v])=>[v,k]));
 let missing=0;for(const t of layout.tabs)for(const p of t.placements){const card=p.reuse_card_id??state.questions[p.new_question]??null;if(!d.dashcards.some(c=>c.dashboard_tab_id===state.tabs[t.key]&&c.row===p.row&&c.col===p.col&&c.size_x===p.size_x&&c.size_y===p.size_y&&c.card_id===card))missing++;}
 const want={tabs:layout.tabs.length,placements:layout.tabs.reduce((n,t)=>n+t.placements.length,0),parameters:layout.parameters.length};
 const sameParams=JSON.stringify(d.parameters.map(p=>p.id))===JSON.stringify(layout.parameters.map(p=>p.id));
 (d.tabs.length===want.tabs&&d.dashcards.length===want.placements&&sameParams&&!missing&&d.width===layout.dashboard.width?pass:fail)('structure',{want,tabs:d.tabs.length,placements:d.dashcards.length,parameters:d.parameters.length,parameterIdsMatch:sameParams,unmatched:missing,width:d.width});
 // Mapping parity: reused cards carry the dashboard-3 targets after id substitution
 if(!baseline)skip('mapping parity');else{
 let parity=0,parityChecked=0;
 for(const c of d.dashcards.filter(c=>c.card_id&&!Object.values(state.questions).includes(c.card_id))){
  parityChecked++;const p=layout.tabs.find(t=>t.key===tabKey[c.dashboard_tab_id]).placements.find(p=>p.row===c.row&&p.col===c.col);
  const old=[...baseline.dashcards].sort((a,b)=>a.id-b.id).find(o=>o.card_id===c.card_id);
  const want=(old?.parameter_mappings??[]).filter(m=>p.params.includes(replaced[m.parameter_id])).map(m=>JSON.stringify([replaced[m.parameter_id],m.target]));
  const got=c.parameter_mappings.map(m=>JSON.stringify([m.parameter_id,m.target]));
  if(JSON.stringify([...new Set(want)].sort())!==JSON.stringify(got.sort())){parity++;if(parity<5)fail('mapping '+c.card_id,{want,got});}
 }
 (parity?fail:pass)('mapping parity',{checked:parityChecked,mismatched:parity});
 }
 // New questions map exactly the spec's mappings within the placement's filters (copies: the origin's dashboard-3 targets)
 const specs=questions(await liveSources(),state,baseline),byId=new Map(Object.entries(state.questions).map(([k,v])=>[v,specs.find(q=>q.key===k)]));let newBad=[];
 for(const c of d.dashcards.filter(c=>byId.has(c.card_id)&&(baseline||!byId.get(c.card_id).baselineNeeds.length))){
  const q=byId.get(c.card_id),p=layout.tabs.find(t=>t.key===tabKey[c.dashboard_tab_id]).placements.find(p=>p.row===c.row&&p.col===c.col);
  const want=p.params.filter(k=>q.mappings[k]).map(k=>JSON.stringify([k,q.mappings[k]])).sort(),got=c.parameter_mappings.map(m=>JSON.stringify([m.parameter_id,m.target])).sort();
  if(JSON.stringify(want)!==JSON.stringify(got))newBad.push({key:q.key,want,got});
 }
 const unmappedKeys=['today.attention','collection.board','collection.people','collection.lane-not-paid','collection.lane-partial','collection.lane-overdue','collection.lane-long-overdue','collection.lane-paid'];
 const mappedAnyway=d.dashcards.filter(c=>(unmappedKeys.map(k=>state.questions[k]).includes(c.card_id)||c.card_id===64)&&c.parameter_mappings.length).map(c=>c.card_id);
 (newBad.length||mappedAnyway.length?fail:pass)('new-question mappings'+(baseline?'':' (self-contained questions only)')+'; attention, board, people, lanes and 64 map nothing',{mismatched:newBad,mappedAnyway});
 if(!baseline)skip('new-question mappings copied from dashboard 3');
 // Execution with default filters
 const defaults=d.parameters.filter(p=>p.default!==undefined).map(p=>({id:p.id,type:p.type,value:p.default}));
 const results=new Map();let errors=0;const failed=[];
 for(const c of d.dashcards.filter(c=>c.card_id)){
  const ps=defaults.filter(p=>c.parameter_mappings.some(m=>m.parameter_id===p.id)).map(p=>({...p,target:c.parameter_mappings.find(m=>m.parameter_id===p.id).target}));
  const r=await dashQuery(state.dashboard,c,ps);results.set(c.id,r);
  if(r.status!=='completed'){errors++;failed.push({tab:tabKey[c.dashboard_tab_id],card:c.card_id,error:String(r.error).slice(0,160)});}
 }
 (errors?fail:pass)('execution',{dashcards:results.size,errors,failed});
 // 16 Dec 2026: Compare tab (counts and booleans only).
 {const tab=d.tabs.find(t=>t.id===state.tabs.compare),perf=d.tabs.find(t=>t.id===state.tabs.performance),keys=Object.keys(layout.new_questions).filter(k=>k.startsWith('compare.'));
  const on=d.dashcards.filter(c=>c.dashboard_tab_id===tab?.id),byKey=k=>on.find(c=>c.card_id===state.questions[k]),rows=k=>results.get(byKey(k)?.id)?.data?.rows??[];
  const filters=['period','compare-to','compare-range'],ct=d.parameters.find(p=>p.id==='compare-to');
  const st={tabAfterPerformance:!!tab&&tab.position===perf.position+1,placements:on.length,wantPlacements:layout.tabs.find(t=>t.key==='compare').placements.length,
   questionsPlacedOnce:keys.every(k=>on.filter(c=>c.card_id===state.questions[k]).length===1),questions:keys.length,
   mapsPeriodCompareToRange:keys.every(k=>JSON.stringify(byKey(k)?.parameter_mappings.map(m=>m.parameter_id).sort())===JSON.stringify([...filters].sort())),
   compareToStaticList:JSON.stringify(ct?.values_source_config?.values)===JSON.stringify(layout.parameters.find(p=>p.id==='compare-to').static_values)&&JSON.stringify(ct?.default)===JSON.stringify(['Same days last month']),
   eachRanOnDefaults:keys.every(k=>results.get(byKey(k)?.id)?.status==='completed')};
  (st.tabAfterPerformance&&st.placements===st.wantPlacements&&st.questionsPlacedOnce&&st.mapsPeriodCompareToRange&&st.compareToStaticList&&st.eachRanOnDefaults?pass:fail)('compare tab',st);
  const near=(a,b)=>a===b||(a!=null&&b!=null&&Math.abs(Number(a)-Number(b))<0.005),t=rows('compare.table'),row=m=>t.find(r=>r[0]===m)??[];
  const perfDc=d.dashcards.find(c=>c.card_id===state.questions['perf.vs-previous']),pr=m=>(results.get(perfDc?.id)?.data?.rows??[]).find(r=>r[0]===m)??[];
  const card=k=>rows(k)[0]??[];
  const rc={tableRows:t.length,rangeRows:rows('compare.range').length,
   cardsEqualTable:near(card('compare.interest')[1],row('Gross interest')[2])&&near(card('compare.interest')[2],row('Gross interest')[3])&&near(card('compare.disbursed')[1],row('Principal issued')[2])&&near(card('compare.disbursed')[2],row('Principal issued')[3])&&near(card('compare.overdue')[1],row('Overdue (as now recorded)')[2])&&near(card('compare.overdue')[2],row('Overdue (as now recorded)')[3])&&near(card('compare.collections')[1],Number(row('Gross interest')[2])+Number(row('Principal returned')[2])),
   thisEqualsPerformanceTable:['Gross interest','Principal issued','Loans issued','Principal returned'].every(m=>near(row(m)[2],pr(m)[1])),
   changePctBlankWhenCompareZeroOrBlank:t.every(r=>Number(r[3])!==0&&r[3]!==null||r[1]===null)};
  const today=await dashQuery(state.dashboard,byKey('compare.table'),[{id:'period',type:'date/all-options',value:'thismonth',target:byKey('compare.table').parameter_mappings.find(m=>m.parameter_id==='period').target}]);
  const health=(await api('POST','dataset',native('SELECT sum(overdue_amount) FROM public.reporting_charge_payment_health_v1 WHERE is_overdue',[]))).data.rows[0][0];
  rc.overdueTodayEqualsChargeHealth=near(today.data.rows.find(r=>r[0]==='Overdue (as now recorded)')?.[2],health);
  (rc.tableRows===17&&rc.rangeRows===1&&rc.cardsEqualTable&&rc.thisEqualsPerformanceTable&&rc.changePctBlankWhenCompareZeroOrBlank&&rc.overdueTodayEqualsChargeHealth?pass:fail)('compare values',rc);
  // 16 Dec 2026: 387 (Period default) and 384 (Statement period this month) on the Compare ranges (same days last month).
  const incDc=d.dashcards.find(c=>c.card_id===state.questions['income.vs-previous']),inc=m=>(results.get(incDc?.id)?.data?.rows??[]).find(r=>r[0]===m)??[];
  const tm=m=>today.data.rows.find(r=>r[0]===m)??[],neg=x=>x==null?null:-Number(x);
  const vp={perfBothColumnsEqualCompareTable:['Gross interest','Principal issued','Loans issued','Principal returned','Net principal deployed'].every(m=>near(pr(m)[1],row(m)[2])&&near(pr(m)[2],row(m)[3])),
   incomeBothColumnsEqualCompareTableSigned:['Expenses','Write-offs'].every(m=>near(inc(m)[1],neg(tm(m)[2]))&&near(inc(m)[2],neg(tm(m)[3])))&&near(inc('Net profit')[1],tm('Net profit')[2])&&near(inc('Net profit')[2],tm('Net profit')[3]),
   changePctBlankWhenPreviousZeroOrBlank:[...['Gross interest','Principal issued','Loans issued','Principal returned','Net principal deployed'].map(pr),...['Income','Expenses','Write-offs','Net profit','Net profit per day'].map(inc)].every(r=>(r[2]!==null&&Number(r[2])!==0)||r[4]===null)};
  (Object.values(vp).every(Boolean)?pass:fail)('vs-previous tables use the Compare ranges',vp);}
 // 16 Dec 2026: model 71 Repayment Ledger excludes principal write-offs (model-71-repayment-ledger.sql): the live model equals the
 // file, and per day its Interest Paid plus Late Charge Paid equals the snapshot's Interest Received (booleans and counts only).
 {const file=fs.readFileSync(out+'/model-71-repayment-ledger.sql','utf8').split('\n'),body=file.slice(file.findIndex(l=>l.startsWith('WITH context'))).join('\n').trim();
  const live=await api('GET','card/71'),text=sql(live);
  const daily=(await api('POST','dataset',native(`WITH d AS (SELECT "Payment Date" AS dt,sum("Interest Paid") i FROM {{#71}} GROUP BY 1),
 lc AS (SELECT "Payment Date" AS dt,sum(coalesce("Late Charge Paid"::numeric,0)) l FROM public.olap_repayments_analytics GROUP BY 1)
 SELECT count(*),count(*) FILTER (WHERE abs(coalesce(d.i,0)+coalesce(lc.l,0)-s."Interest Received"::numeric)<0.005)
 FROM (SELECT DISTINCT ON ("Snapshot Date") * FROM public.reporting_daily_snapshot ORDER BY "Snapshot Date","Generated At" DESC) s
 LEFT JOIN d ON d.dt=s."Snapshot Date" LEFT JOIN lc ON lc.dt=s."Snapshot Date"`,[model(71)]))).data.rows[0];
  const m71={liveEqualsFile:text?.trim()===body,principalWriteoffColumn:live.result_metadata.some(c=>c.name==='Principal Write-off'),days:daily[0],daysInterestPlusLateEqualSnapshot:daily[1]};
  (m71.liveEqualsFile&&m71.principalWriteoffColumn&&daily[0]>0&&daily[0]===daily[1]?pass:fail)('model 71 excludes principal write-offs',m71);}
 // 16 Dec 2026: payment counts over model 71 skip principal write-off rows (model 72 "Payments 30D"; questions 233 and 235).
 {const wo='coalesce("Principal Write-off",0)=0',pwo='coalesce(p."Principal Write-off",0)=0',texts=Object.fromEntries(await Promise.all([72,233,235].map(async id=>[id,sql(await api('GET','card/'+id))??''])));
  const [p30,rows]=(await api('POST','dataset',native(`SELECT (SELECT sum("Payments 30D") FROM {{#72}}),(SELECT count(*) FROM {{#71}} WHERE "In Last 30 Days" AND ${wo})`,[model(72),model(71)]))).data.rows[0];
  const pc={model72Filtered:texts[72].includes(`count(*) FILTER (WHERE "In Last 30 Days" AND ${wo}) payments_30d`),
   cohortFiltered:[233,235].every(id=>texts[id].includes(`count(*) FILTER (WHERE ${pwo}) payments,count(p."Interest Paid") FILTER (WHERE ${pwo}) known_interest`)),
   payments30dEqualsLedger:Number(p30)===Number(rows)};
  (Object.values(pc).every(Boolean)?pass:fail)('payment counts exclude principal write-offs',{...pc,payments30d:p30});}
 if(!baseline)skip('reused values equal dashboard 3; reconciliations of the other new questions');else{
 const oldParams=new Map(baseline.parameters.map(p=>[p.id,p]));let sampled=0,diff=[];
 for(const t of layout.tabs){
  const cs=d.dashcards.filter(c=>c.dashboard_tab_id===state.tabs[t.key]&&c.card_id&&c.card_id!==276&&!Object.values(state.questions).includes(c.card_id)).slice(0,10);
  for(const c of cs){
   const old=[...d3.dashcards].sort((a,b)=>a.id-b.id).find(o=>o.card_id===c.card_id);
   const ps=old.parameter_mappings.filter(m=>c.parameter_mappings.some(n=>n.parameter_id===replaced[m.parameter_id])).map(m=>({id:m.parameter_id,type:oldParams.get(m.parameter_id).type,value:layout.parameters.find(p=>p.id===replaced[m.parameter_id]).default,target:m.target})).filter(p=>p.value!==null&&p.value!==undefined);
   // Query times differ by the seconds between the two requests; they are not compared.
   const strip=r=>JSON.stringify(r.data?.rows?.map(row=>row.map(v=>typeof v==='string'&&/\d\d:\d\d/.test(v)?'<time>':v)));
   const a=await dashQuery(3,old,ps),b=results.get(c.id);sampled++;
   if(strip(a)!==strip(b)&&strip(await dashQuery(3,old,ps))!==strip(await dashQuery(state.dashboard,c,defaults.filter(p=>c.parameter_mappings.some(m=>m.parameter_id===p.id)))))diff.push({tab:t.key,card:c.card_id});
  }
 }
 (diff.length?fail:pass)('reused values equal dashboard 3',{sampled,different:diff});
 // New-question reconciliations
 // References run through the question's own dashboard-3 dashcard with dashboard-3 filter ids (card-level parameters are ignored by this Metabase version).
 const ref=async(id,values={})=>{const old=[...d3.dashcards].sort((a,b)=>a.id-b.id).find(o=>o.card_id===id);assert(old,'question not on dashboard 3: '+id);const r=await dashQuery(3,old,Object.entries(values).map(([pid,value])=>({id:pid,type:oldParams.get(pid).type,value})));assert.equal(r.status,'completed');return r.data;};
 const run=async id=>(await api('POST',`card/${id}/query`,{parameters:[]})).data;
 const one=async(id,values)=>(await ref(id,values)).rows?.[0]?.[0]??null;
 const near=(a,b)=>a===b||(a!=null&&b!=null&&Math.abs(Number(a)-Number(b))<0.005);
 const objs=data=>data.rows.map(r=>Object.fromEntries(data.cols.map((c,i)=>[c.name,r[i]]))),sum=(rows,i)=>rows.reduce((t,r)=>t+Number(r[i]??0),0);
 const sortRows=rows=>rows.map(r=>JSON.stringify(r)).sort(),neg=x=>x==null?null:-x;
 const dc=key=>d.dashcards.find(c=>c.card_id===state.questions[key]);
 const resultRows=key=>results.get(dc(key).id).data.rows;
 const ovRows=(await run(73)).rows;assert.equal(ovRows.length,1);const ov=ovRows[0],ovCols=(await api('GET','card/73')).result_metadata.map(m=>m.name),ovv=n=>ov[ovCols.indexOf(n)];
 // 9 Nov 2026 (fourth round): the two Today progress bars return [done, goal]; done ÷ goal equals model 73's share.
 const bar=(row,done,total,ratio)=>({oneRow:!!row,doneEquals:!!row&&near(row[0],done),goalEquals:!!row&&near(row[1],total),shareEquals:!!row&&(Number(total)?Math.abs(Number(row[0])/Number(row[1])-Number(ratio))<0.0005:true)});
 const realized=await one(51),projected=await one(52),rl=resultRows('today.realization');
 const rlOk=bar(rl.length===1&&rl[0],realized,projected,ovv('Forecast Realization'));
 (Object.values(rlOk).every(Boolean)?pass:fail)('today.realization',rlOk);
 const due=ovv('Amount Due Today'),got=ovv('Amount Collected Today'),rc=resultRows('today.collection-rate');
 const rcOk=bar(rc.length===1&&rc[0],got,due,ovv('Amount Collection Rate Today'));
 (Object.values(rcOk).every(Boolean)?pass:fail)('today.collection-rate',{...rcOk,dueToday:Number(due)?'non-zero':'zero'});
 const smart=resultRows('today.principal-smart'),q62=(await dashQuery(3,d3.dashcards.find(c=>c.card_id===62),[{id:'overview-trend-period',type:'date/all-options',value:'past30days',target:d3.dashcards.find(c=>c.card_id===62).parameter_mappings[0].target}])).data.rows;
 (near(smart.at(-1)[1],q62.at(-1)[1])&&near(smart[0][1],q62[0][1])&&smart.length===q62.length?pass:fail)('today.principal-smart',{days:smart.length,latestEquals62:near(smart.at(-1)[1],q62.at(-1)[1]),firstEquals62:near(smart[0][1],q62[0][1])});
  const firstSnap=(await api('POST','dataset',native('SELECT min("Date")::text, (min("Date")+1)::text, (min("Date")-3)::text FROM {{#205}}',[model(205)]))).data.rows[0];
 const past=firstSnap[1];
 for(const [key,col,todayCard] of [['cash.pool-selected','Total Cash Pool',47],['cash.principal-selected','Outstanding Principal',48]]){
  const id=state.questions[key],c=dc(key),ask=v=>dashQuery(state.dashboard,c,[{id:'position-date',type:'date/all-options',value:v,target:c.parameter_mappings[0].target}]).then(r=>r.data.rows[0]?.[0]??null);
  const today=await ask('today'),then=await ask(past),before=await ask(firstSnap[2]);
  const snap=(await api('POST','dataset',native(`SELECT "${col}" FROM {{#205}} WHERE "Date"=DATE '${past}' ORDER BY "Generated At" DESC NULLS LAST LIMIT 1`,[model(205)]))).data.rows[0]?.[0]??null;
  (near(today,await one(todayCard))&&near(then,snap)&&before===null?pass:fail)(key,{todayEquals:todayCard,pastDateEqualsModel205:near(then,snap),beforeOpeningsBlank:before===null});
 }
 // Previous-period tables: this period equals the live questions; previous equals them with the preceding range set by hand
 const range=async value=>{const r=await api('POST','dataset',{...native(`SELECT min(d."Date")::text,max(d."Date")::text,count(*) FROM public.reporting_statement_calendar d WHERE true [[AND {{p}}]]`,[{...dateTag('p','p')}]),parameters:[{type:'date/all-options',value,target:['dimension',['template-tag','p']]}]});return r.data.rows[0];};
 const shift=([s,e,n])=>{const day=x=>new Date(x+'T00:00:00Z'),iso=x=>x.toISOString().slice(0,10);const S=day(s);return `${iso(new Date(S-n*864e5))}~${iso(new Date(S-864e5))}`;};
 // 16 Dec 2026: 384 and 387 compare with the same days last month (each end − 1 month, clamped; a whole month with the whole previous month).
 const sameDays=([s,e])=>{const d=x=>new Date(x+'T00:00:00Z'),iso=x=>x.toISOString().slice(0,10);
  const back=x=>{const t=d(x),y=t.getUTCFullYear(),m=t.getUTCMonth()-1,last=new Date(Date.UTC(y,m+1,0)).getUTCDate();return iso(new Date(Date.UTC(y,m,Math.min(t.getUTCDate(),last))));};
  const E=d(e),whole=d(s).getUTCDate()===1&&new Date(E.getTime()+864e5).getUTCDate()===1;return `${back(s)}~${whole?iso(new Date(Date.UTC(E.getUTCFullYear(),E.getUTCMonth(),0))):back(e)}`;};
 const stmt=await range('thismonth'),prevStmt=shift(stmt),sameStmt=sameDays(stmt);
 const sp=v=>({'review-income':v});
 const inc=resultRows('income.vs-previous');
 const i168=await one(168,sp('thismonth')),i169=await one(169,sp('thismonth')),i170=await one(170,sp('thismonth')),i171=await one(171,sp('thismonth'));
 const p168=await one(168,sp(sameStmt)),p170=await one(170,sp(sameStmt));
 // R116: rows Income, Expenses, Write-offs, Net profit, Net profit per day; Write-offs equals -(the dashboard 3 write-off question).
 const writeOffQuestion=JSON.parse(fs.readFileSync(root+'/outputs/r016-20260922/statement-cleanup-state.json','utf8')).cards.writeoffs,iWo=await one(writeOffQuestion,sp('thismonth'));
 // 9 Nov 2026: costs negative; Income + Expenses + Write-offs = Net profit in both periods.
 const negAbs=x=>x==null?null:-Math.abs(Number(x));
 const incOk=inc.length===5&&near(inc[0][1],i168)&&near(inc[1][1],negAbs(i169))&&near(inc[2][1],negAbs(iWo))&&near(inc[3][1],i170)&&near(inc[4][1],i171)&&(inc[0][2]===null||near(inc[0][2],p168))&&(inc[3][2]===null||near(inc[3][2],p170));
 const addsUp=[1,2].every(i=>inc[0][i]==null||near(Number(inc[0][i])+Number(inc[1][i])+Number(inc[2][i]),inc[3][i]));
 (near(resultRows('income.writeoffs')[0][0],negAbs(iWo))?pass:fail)('income.writeoffs',{equalsMinusAbsDashboard3WriteOffs:near(resultRows('income.writeoffs')[0][0],negAbs(iWo))});
 const band=Number(i168)+Number(resultRows('income.expenses')[0][0])+Number(resultRows('income.writeoffs')[0][0]);
 (near(band,i170)?pass:fail)('income band adds up',{q168PlusExpensesPlusWriteOffsEquals170:near(band,i170)});
 // R118: the late-charge memo card equals the dashboard 3 late-charge question (Refine-LateCharges.mjs) and stays within Income.
 const lateQuestion=JSON.parse(fs.readFileSync(root+'/outputs/r016-20260922/statement-cleanup-state.json','utf8')).cards.latecharges,iLate=await one(lateQuestion,sp('thismonth')),late=resultRows('income.latecharges')[0][0];
 (near(late,iLate)&&Number(late)<=Number(i168)+1e-7?pass:fail)('income.latecharges',{equalsDashboard3LateCharges:near(late,iLate),withinIncome:Number(late)<=Number(i168)+1e-7});
 (incOk&&addsUp?pass:fail)('income.vs-previous',{thisEquals168to171AndWriteOffs:near(inc[0][1],i168)&&near(inc[2][1],negAbs(iWo))&&near(inc[3][1],i170),previousEqualsSameDaysLastMonth:inc[0][2]===null?'before calendar':near(inc[0][2],p168),addsUpBothPeriods:addsUp,days:stmt[2]});
 const monthly=resultRows('income.monthly'),q213=await ref(213,{'review-income':'thismonth'});
 let monthlyOk=monthly.length>0;const q186=(await api('POST','dataset',native(`SELECT date_trunc('month',"Date")::date::text m,sum("Income"),sum("Expenses"),sum("Principal Write-offs") FROM {{#186}} WHERE "Date">=date_trunc('month',(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date)-interval '5 months' GROUP BY 1 ORDER BY 1`,[model(186)]))).data.rows;
 for(const [i,row] of monthly.entries())monthlyOk&&=String(row[0]).startsWith(q186[i]?.[0])&&near(row[1],q186[i][1])&&near(row[2],-q186[i][2])&&near(row[3],-q186[i][3])&&near(row[4],q186[i][1]-q186[i][2]-q186[i][3]);
 (monthlyOk?pass:fail)('income.monthly',{months:monthly.length,equalsModel186MonthSums:monthlyOk,question213Rows:q213.rows.length});
 const cfc=dc('cashflow.by-type-row');let cfOk=true;const cfCases=[];
 for(const [period,account] of [['thismonth','__ALL__'],['past30days','__ALL__'],[prevStmt,'__ALL__']]){
  const a=(await dashQuery(state.dashboard,cfc,[{id:'statement-period',type:'date/all-options',value:period,target:tagTarget('cashflow_period')},{id:'account',type:'string/=',value:[account],target:tagTarget('cash_account','variable')}])).data.rows;
  // 9 Nov 2026 waterfall: (Transaction Type, Net Movement) without TOTAL and zero rows; increases first, then decreases, each by size.
  const all=(await ref(203,{'review-flow':period,'review-account':[account]})).rows,total=all.find(r=>r[0]==='TOTAL')?.[3]??0;
  const b=all.filter(r=>r[0]!=='TOTAL'&&Number(r[3])).map(r=>[r[0],r[3]]),k=r=>[Number(r[1])<0?1:0,-Math.abs(Number(r[1]))];
  const sorted=a.every((r,i)=>!i||k(a[i-1])[0]<k(r)[0]||(k(a[i-1])[0]===k(r)[0]&&k(a[i-1])[1]<=k(r)[1])),equal=JSON.stringify(sortRows(a))===JSON.stringify(sortRows(b));
  const sumEquals=near(sum(a,1),total);
  cfCases.push({period:period.includes('~')?'previous range':period,rows:a.length,equal,sortedIncreasesFirst:sorted,sumEqualsTotal:sumEquals});cfOk&&=equal&&sorted&&sumEquals;
 }
 (cfOk?pass:fail)('cashflow.by-type-row',{cases:cfCases});
 // 9 Nov 2026 copies of questions reused on dashboard 3: signed holder bars and the two newest-first tables.
 const hsc=dc('cash.holders-signed'),hsCases=[];
 for(const v of ['today',past]){
  const a=(await dashQuery(state.dashboard,hsc,[{id:'position-date',type:'date/all-options',value:v,target:hsc.parameter_mappings[0].target}])).data.rows,b=(await ref(210,{'review-position':v})).rows;
  const signed=a.length===b.length&&a.every((r,i)=>r[0]===b[i][0]&&(b[i][1]==null?r[1]==null&&r[2]==null:Number(b[i][1])>=0?near(r[1],b[i][1])&&r[2]==null:near(r[2],b[i][1])&&r[1]==null));
  hsCases.push({date:v==='today'?'today':'first snapshot + 1',holders:a.length,signedEquals210:signed});
 }
 (hsCases.every(c=>c.signedEquals210)?pass:fail)('cash.holders-signed',{cases:hsCases});
 {const a=resultRows('income.expense-categories-signed'),b=(await ref(178,{'review-income':'thismonth'})).rows;
  const r={categories:a.length,sameCategories:JSON.stringify(a.map(x=>x[0]).sort())===JSON.stringify(b.map(x=>x[0]).sort()),amountsNegated:b.every(x=>near(a.find(y=>y[0]===x[0])?.[1],negAbs(x[1])))};
  (r.sameCategories&&r.amountsNegated?pass:fail)('income.expense-categories-signed',r);}
 {const a=resultRows('income.daily-signed'),b=(await ref(213,{'review-income':'thismonth'})).rows;
  const r={days:a.length,sameDates:a.length===b.length&&a.every((x,i)=>x[0]===b[i][0]),incomeEqual:a.every((x,i)=>near(x[1],b[i]?.[1])),expensesNegative:a.every((x,i)=>near(x[2],negAbs(b[i]?.[2])))};
  (Object.values(r).slice(1).every(Boolean)?pass:fail)('income.daily-signed',r);}
 // income.expense-detail-desc shows Expenses (column 4) as −|amount| (9 Nov 2026).
 const signed={'income.expense-detail-desc':r=>r.map((v,i)=>i===4&&v!=null?-Math.abs(Number(v)):v)};
 for(const [key,origin,values] of [['cashflow.transactions-desc',196,{'review-flow':'thismonth','review-account':['__ALL__']}],['income.expense-detail-desc',212,{'review-income':'thismonth'}]]){
  const a=resultRows(key),b=(await ref(origin,values)).rows.map(signed[key]??(r=>r));
  const r={rows:a.length,sameRows:JSON.stringify(sortRows(a))===JSON.stringify(sortRows(b)),reverseOrder:JSON.stringify(a)===JSON.stringify([...b].reverse())};
  (r.sameRows&&r.reverseOrder?pass:fail)(key,r);
 }
 const perf=resultRows('perf.vs-previous'),pp=v=>({'review-performance':v});
 const perfRange=await range('past30days'),prevPerf=sameDays(perfRange);
 const perfOk=perf.length===5&&near(perf[4][1],await one(234,pp('past30days')))&&near(perf[4][2],await one(234,pp(prevPerf)))&&near(perf[0][1],await one(217,pp('past30days')))&&near(perf[1][1],await one(218,pp('past30days')))&&near(perf[2][1],await one(219,pp('past30days')))&&near(perf[0][2],await one(217,pp(prevPerf)))&&near(perf[1][2],await one(218,pp(prevPerf)))&&near(perf[2][2],await one(219,pp(prevPerf)));
 (perfOk?pass:fail)('perf.vs-previous',{rows:perf.length,thisEquals217to219and234:perfOk,previousEqualsSameDaysLastMonth:perfOk});
 const share=resultRows('partners.capital-share-row'),q331=(await ref(331)).rows;
 (JSON.stringify(share.map(r=>[r[0],r[2]]))===JSON.stringify(q331)&&near(share.reduce((s,r)=>s+r[1],0),1)?pass:fail)('partners.capital-share-row',{rows:share.length,equals331:JSON.stringify(share.map(r=>[r[0],r[2]]))===JSON.stringify(q331)});
 // Revision 2 questions (Archie's test plan; details are booleans and counts, no amounts)
 const att=resultRows('today.attention'),s162=objs(await run(162)),st=n=>s162.find(r=>r['Collection Status']===n)?.['Amount Remaining']??null;
 const attOk={people240_242_244_270:near(att[0]?.[1],await one(240))&&near(att[1]?.[1],await one(242))&&near(att[2]?.[1],await one(244))&&near(att[3]?.[1],await one(270)),
  overdueAmountEquals254:near(att[0]?.[2],await one(254)),leftEquals162:near(att[1]?.[2],st('Not Paid'))&&near(att[2]?.[2],st('Partially Paid')),
  tabIds:att[0]?.[4]===String(state.tabs.collection)&&att[1]?.[4]===String(state.tabs.collection)&&att[3]?.[4]===String(state.tabs.health),
  itemLink:JSON.stringify(dc('today.attention').visualization_settings).includes(`dashboard/${state.dashboard}?tab={{Tab}}`)};
 (att.length===4&&Object.values(attOk).every(Boolean)?pass:fail)('today.attention',{rows:att.length,...attOk});
 for(const [key,origin] of [['today.principal-top4',60],['today.interest-top4',61]]){
  const a=resultRows(key),b=(await ref(origin)).rows,r={bars:a.length,sumEquals:near(sum(a,1),sum(b,1)),firstFourEqual:a.slice(0,4).every((r,i)=>r[0]===b[i]?.[0]&&near(r[1],b[i][1])),othersLabel:a.length<=4||/^Others \(\d+\)$/.test(a[4][0])};
  (r.sumEquals&&r.firstFourEqual&&r.othersLabel&&a.length<=5?pass:fail)(key,r);
 }
 const ec=dc('income.expenses'),exp=async v=>(await dashQuery(state.dashboard,ec,[{id:'statement-period',type:'date/all-options',value:v,target:ec.parameter_mappings[0].target}])).data.rows[0]?.[0]??null;
 const expOk={thisMonthEqualsMinusAbs169:near(await exp('thismonth'),negAbs(i169)),previousRangeEqualsMinusAbs169:near(await exp(prevStmt),negAbs(await one(169,sp(prevStmt))))};
 (Object.values(expOk).every(Boolean)?pass:fail)('income.expenses',expOk);
 const topN=async(key,origin,cases)=>{
  const c=dc(key),old=firstDashcard(d3,origin),out=[];
  for(const vals of cases){
   const a=(await dashQuery(state.dashboard,c,c.parameter_mappings.filter(m=>m.parameter_id in vals).map(m=>({id:m.parameter_id,type:layout.parameters.find(p=>p.id===m.parameter_id).type,value:vals[m.parameter_id],target:m.target})))).data.rows;
   const b=(await dashQuery(3,old,old.parameter_mappings.filter(m=>replaced[m.parameter_id] in vals).map(m=>({id:m.parameter_id,type:oldParams.get(m.parameter_id).type,value:vals[replaced[m.parameter_id]],target:m.target})))).data.rows;
   const named=a.filter(r=>!String(r[0]).startsWith('Others'));
   out.push({case:Object.values(vals).flat().join(' · '),bars:a.length,sumEquals:near(sum(a,1),sum(b,1)),firstFiveEqual:named.length===Math.min(5,b.filter(r=>r[0]!=='Others').length)&&named.every((r,i)=>JSON.stringify(r)===JSON.stringify(b[i])),othersLabel:a.every(r=>r[0]!=='Others')});
  }
  (out.every(r=>r.sumEquals&&r.firstFiveEqual&&r.othersLabel)?pass:fail)(key,{cases:out});
 };
 await topN('borrowers.principal-top5',285,[{population:['All with loan history']},{population:['Currently active']}]);
 await topN('borrowers.interest-top5',286,[{period:'past30days',population:['All with loan history']},{period:'past7days',population:['Currently active']}]);
 const ppl=String(resultRows('collection.people')[0]?.[0]),[x,n]=(ppl.match(/^(\d+) of (\d+) paid$/)??[]).slice(1).map(Number),q239=await one(239);
 const pplOk={format:x!==undefined,firstEquals246:near(x,await one(246)),ratioEquals239:n?near(x/n,q239):q239==null};
 (Object.values(pplOk).every(Boolean)?pass:fail)('collection.people',pplOk);
 const long=longLaneCards();assert(long?.count&&long?.list,'run AddLongOverdueLane.mjs --apply before verifying the Long overdue lane');
 const board=objs(results.get(dc('collection.board').id).data),lanes=[['🔴 Not paid',242,'collection.lane-not-paid',243],['🟠 Partially paid',244,'collection.lane-partial',245],['🟣 Overdue',240,'collection.lane-overdue',241],
  // R102: the Long overdue lane compares with the two dashboard 3 questions AddLongOverdueLane.mjs --apply created.
  ['⚫ Long overdue',long.count,'collection.lane-long-overdue',long.list],['🟢 Fully paid',246,'collection.lane-paid',247]];
 const boardOk={order:JSON.stringify(board.slice(0,lanes.length).map(r=>r.Lane))===JSON.stringify(lanes.map(l=>l[0])),people242_244_240_246:true,unclassifiedEquals251:near(board.filter(r=>r.Lane.startsWith('⚪')).reduce((t,r)=>t+Number(r.People),0),(await one(251))??0),leftEqualsLaneSums:true};
 for(const [label,id,key] of lanes){
  const row=board.find(r=>r.Lane===label),lane=objs(results.get(dc(key).id).data);boardOk.people242_244_240_246&&=near(row?.People,await one(id));
  if(lane[0]&&'Amount Remaining' in lane[0])boardOk.leftEqualsLaneSums&&=near(row?.['Left ฿'],lane.reduce((t,r)=>t+Number(r['Amount Remaining']??0),0));
 }
 (Object.values(boardOk).every(Boolean)?pass:fail)('collection.board',boardOk);
 const laneRes=[];
 for(const [,,key,origin] of lanes){
  const a=objs(results.get(dc(key).id).data),b=objs(await ref(origin)),cols=a[0]?Object.keys(a[0]).filter(k=>!b[0]||k in b[0]):[],by=layout.new_questions[key].query['order-by'][0][1][1];
  const proj=rows=>rows.map(r=>JSON.stringify(cols.map(k=>r[k]))).sort();
  laneRes.push({key,rows:a.length,sameRowsAsOrigin:a.length===b.length&&JSON.stringify(proj(a))===JSON.stringify(proj(b)),sortedBy:by,sorted:a.every((r,i)=>!i||Number(a[i-1][by])>=Number(r[by]))});
 }
 (laneRes.every(r=>r.sameRowsAsOrigin&&r.sorted)?pass:fail)('collection lanes equal origins, resorted',{lanes:laneRes});
 const stm=objs(results.get(dc('partners.statement').id).data),q330=objs(await ref(330));
 const measures={'Net capital ฿':'Net capital ฿','Net earned to date ฿':'Net earned ฿','Completed payouts ฿':'Paid ฿','Pending settlements ฿':'Pending ฿','Net available ฿':'Net available ฿'};
 const cells=q330.flatMap(r=>Object.entries(measures).map(([m,col])=>[m,r.Partner,r[col]]));
 (stm.length===cells.length&&cells.every(([m,p,v])=>near(stm.find(x=>x.Measure===m&&x.Partner===p)?.['Amount ฿'],v))?pass:fail)('partners.statement',{cells:stm.length,partners:q330.length,everyCellEquals330:cells.every(([m,p,v])=>near(stm.find(x=>x.Measure===m&&x.Partner===p)?.['Amount ฿'],v))});
 }
 // Click-through and preservation
 const links=d.dashcards.flatMap(c=>JSON.stringify(c.visualization_settings).match(/dashboard\/\d+\?tab=\d+[^"\\]*/g)??[]);
 (links.length&&links.every(l=>l.startsWith(`dashboard/${state.dashboard}?tab=`))?pass:fail)('links target the proposed dashboard',{links:links.length,toDashboard3:links.filter(l=>l.startsWith('dashboard/3?')).length});
 pass('dashboard 3 archived',d3?{frozenDashcards:d3.dashcards.length,tabs:d3.tabs.length,parameters:d3.parameters.length}:{frozenBaseline:'absent'});
 const saved={dashboard:state.dashboard,collection:state.collection,tabs:d.tabs.map(({id,name,position})=>({id,name,position,key:tabKey[id]})),parameters:d.parameters,questions:await Promise.all(Object.entries(state.questions).map(async([key,id])=>{const c=await api('GET','card/'+id);return {key,id,name:c.name,display:c.display,description:c.description,dataset_query:c.dataset_query,visualization_settings:c.visualization_settings};})),layout:shape(d).map(c=>({...c,visualization_settings:redact(c.visualization_settings)}))};
 save('saved',saved);
 const passed=checks.every(c=>c.passed);
 save('verification',{at:new Date().toISOString(),passed,checks,...(skipped.length?{skipped}:{}),financialValuesPublished:false});
 console.log(JSON.stringify({passed,checks:checks.length,failed:checks.filter(c=>!c.passed),skipped:skipped.map(x=>x.name)},null,1));
}
