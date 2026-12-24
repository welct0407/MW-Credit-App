import {subscribeOfflineDataset,readCachedJson} from './read-cache';
import React,{useEffect,useRef,useState} from 'react';
import type {CommandAccess} from './SelectedCharges';
import {beginRequest} from './request-activity';
import {useContextRefresh} from './context-refresh';
import {costBaht,costTone,wholeBaht} from './display-money';
import {recoveryHidden,withGrossWriteOffs} from './loss-figures';
import {usePartnerWithdrawLabels} from './partner-names';
import {bangkokDay,readProgressTwice,rememberCollectionProgress,rememberedCollectionProgress,type CollectionPage,type CollectionProgress} from './collection-progress';
import {PROFIT_SIGNAL,profitSignalColour} from './dashboard-colours';
const STATUS_COLOURS:Record<string,string>={notPaid:'var(--status-not-paid)',partiallyPaid:'var(--status-partial)',overdue:'var(--status-overdue)',longOverdue:'var(--status-long-overdue)',fullyPaid:'var(--status-paid)'};
// R227 B1: the Thai wording of Today's Dues (Echo's final strings; the percent line and the recovered label are shortened so
// each stays on one line at 320 px).
const TODAYS_DUES_TH={title:'ยอดครบกำหนดวันนี้',nothingDue:'วันนี้ไม่มียอดครบกำหนด',percentOf:(percent:string,dues:string)=>percent+' ของยอดวันนี้ '+dues,recovered:'ได้คืนจากยอดค้าง'} as const;
export function Dashboard({access,thai,readOrigin}:{access:CommandAccess;thai:boolean;readOrigin?:string}){
 const partners=usePartnerWithdrawLabels(access,thai);
 const t=(en:string,th:string)=>thai?th:en,[data,setData]=useState<any>(null),[error,setError]=useState(false),generation=useRef(0),abortRef=useRef<AbortController|null>(null);
 async function load(){const current=++generation.current;abortRef.current?.abort();const controller=new AbortController();abortRef.current=controller;const done=beginRequest();setError(false);try{const {response,data:value,fromCache}=await readCachedJson<any>(access,'/api/dashboard',{signal:controller.signal,onCached:value=>{if(current===generation.current&&!controller.signal.aborted)setData(value)}});if(current!==generation.current||controller.signal.aborted)return;if(!response.ok)throw Error();if(!fromCache)void access.offline?.authorize().catch(()=>{});setData(value)}catch{if(current===generation.current){setData(null);setError(true)}}finally{done()}}
 // biome-ignore lint/correctness/useExhaustiveDependencies: loads once per mount; load is recreated every render and listing it would refetch on every render
 useEffect(()=>{void load();void loadProgress();return()=>{generation.current++;abortRef.current?.abort();progressGeneration.current++;progressAbort.current?.abort()}},[]);useContextRefresh(true,t('Refresh Dashboard','รีเฟรชภาพรวม'),()=>{void load();void loadProgress()});
 // biome-ignore lint/correctness/useExhaustiveDependencies: live dashboard subscription; access is rebuilt every render, so access.offline (the signed-in offline repository) is the identity that resubscribes
 useEffect(()=>subscribeOfflineDataset<any>(access,'/api/dashboard',value=>{setData(value);setError(false)}),[access.offline]);
 // R225 B4 (decision 10): Remaining to Collect, summed in the PWA from the Collection board's own pages (read origin, same
 // cached key and offline dataset as the board; quiet: the card shows Unavailable itself). collection-progress.ts.
 // R228 B2 (owner, 20 December 2026): the bar shows at once. Two passes run together (readProgressTwice): the saved pages
 // only (read-cache policy 'cache-only': the board's cached page or the offline dataset, later pages from the local bundle;
 // chosen over an onCached-driven reader because every page, not just the first, must come from saved data before the
 // network answers) and the quiet network read as before. Saved data shows only while nothing is shown and the network has
 // not answered; the network figure replaces it. The last figure is kept in memory for the signed-in scope and Bangkok
 // business day, so going back to the Dashboard shows it at once; a network failure keeps what is shown, and the figure is
 // Unavailable only when nothing at all is available.
 const progressScope=()=>access.offline?.scopeName&&readOrigin?access.offline.scopeName+'\u0000'+readOrigin:null;
 const [progress,setProgress]=useState<CollectionProgress|'error'|null>(()=>{const scope=progressScope();return scope?rememberedCollectionProgress(scope,bangkokDay()):null});
 const shownProgress=useRef(progress!==null&&progress!=='error'),progressGeneration=useRef(0),progressAbort=useRef<AbortController|null>(null);
 async function loadProgress(){const current=++progressGeneration.current;if(!readOrigin){setProgress('error');return}progressAbort.current?.abort();const controller=new AbortController();progressAbort.current=controller;
  const day=bangkokDay(),scope=progressScope();
  const pages=(policy?:'cache-only')=>async(path:string):Promise<CollectionPage>=>{const {response,data:page}=await readCachedJson<any>(access,path,{origin:readOrigin,signal:controller.signal,quiet:true,...(policy?{policy}:{})});if(!response.ok||!Array.isArray(page?.items))throw Error();return page};
  await readProgressTwice({saved:pages('cache-only'),network:pages(),live:()=>current===progressGeneration.current&&!controller.signal.aborted,shown:()=>shownProgress.current,
   show:value=>{shownProgress.current=true;setProgress(value);if(scope)rememberCollectionProgress(scope,day,value)},fail:()=>setProgress('error')})}
 // biome-ignore lint/correctness/useExhaustiveDependencies: the board's offline dataset changed; access is rebuilt every render, so access.offline is the identity that resubscribes
 useEffect(()=>readOrigin?subscribeOfflineDataset<any>({...access,origin:readOrigin},'/api/collection?limit=100',()=>void loadProgress()):undefined,[access.offline,readOrigin]);
 // R225 B2 (UX-APPLE-COLOR-04): the label colour plus the signal roles only. Costs and withdrawals keep the negative role; the
 // profit, interest and cash figures that had a colour each (olive, orange, blue, teal) use the label colour. R225 B5 (owner
 // feedback, Echo's R224 comparison; B10a, Will: ten since R224's three month figures came back) the profit figures in PROFIT_SIGNAL (dashboard-colours.ts) are positive above zero and negative below
 // (label at zero); the other profit and income lines keep the label colour unless negative; cash and interest forecasts stay
 // neutral; each collection count is in its status colour as well as its dot (label at zero). Tokens: tokens.css (light and
 // dark pairs).
 const color=(key:string,value:unknown)=>{if(value===null||value===undefined)return undefined;if(key==='expensesMtd')return costTone(costAmount(value));if(Number(value)===0)return 'var(--label)';if(PROFIT_SIGNAL.includes(key))return profitSignalColour(key,value);if(['todayProfit','yesterdayProfit','netProfit','activeLoanProfit','realizedProfitMtd','lastMonthRealizedProfit','projectedMonthlyProfit','netProfitMtd','unsettledProfitMtd','operatingIncomeMtd'].includes(key))return Number(value)<0?'var(--negative)':'var(--label)';if(key==='profitCoverageRatio'){const ratio=Number(value);return ratio>=1?'var(--positive)':ratio>0?'var(--warning)':ratio===0?'var(--label-secondary)':undefined;}return ({principalWriteOffsMtd:'var(--negative)',principalLoss:'var(--negative)',lifetimePrincipalLoss:'var(--negative)',tommyWithdrawnMtd:'var(--negative)',lisaWithdrawnMtd:'var(--negative)'} as Record<string,string>)[key]??'var(--label)'};
 const numeric=(value:unknown,_counts=false)=>value===null||value===undefined?t('Unavailable','ไม่มีข้อมูล'):new Intl.NumberFormat(thai?'th-TH':'en-US',{useGrouping:true,minimumFractionDigits:0,maximumFractionDigits:0}).format(Number(value));
 // R102: a count is hidden at zero; longOverdue is also hidden when a cached pre-R102 response lacks it.
 // R116 DSH-4b: "Cash Dashboard" signs Expenses MTD negative (a statement amount); it reads as a positive cost like the
 // write-off line (negated); negative role (R185 UXR-A11Y-01, was #d93025), the label colour at ฿0. R194 (owner): a month whose
 // expenses net to a credit reads "+฿100" in the positive role, not "-฿100" (costBaht/costTone, shared with Cash and Analytics).
 const costAmount=(value:unknown)=>value===null||value===undefined?value:String(-Number(value));
 // R109: principalLoss (lifetime principal loss recognized, a cost) is hidden at zero and when a cached pre-R109 response lacks it.
 // R116: principalWriteOffsMtd (the month's principal write-offs, a positive cost like Expenses) is shown whenever the field
 // is present, ฿0 included and an explicit null as Unavailable; only a cached pre-R116 response without the field hides it.
 // R243: it reads gross, and the losses paid back this month follow it on their own line, only above ฿0.
 const rows=(source:any,entries:string[][],counts=false)=><dl>{entries.filter(([key])=>!(key==='principalLoss'&&(source[key]===undefined||source[key]===null||Number(source[key])===0))&&!((key==='principalWriteOffsMtd'||key==='lastMonthRealizedProfit'||key==='netProfit'||key==='lifetimePrincipalLoss')&&source[key]===undefined)&&!recoveryHidden(key,source)).filter(([key])=>!counts||(source[key]!==0&&!(key==='longOverdue'&&source[key]===undefined))).map(([key,en,th])=><div key={key} className={key==='availableCashPool'?'dashboard-wide dashboard-available-pool':key==='totalCashPool'?'dashboard-wide':undefined}><dt>{t(en,th)}</dt><dd style={{color:color(key,source[key])}}>{source[key]===null||source[key]===undefined?t('Unavailable','ไม่มีข้อมูล'):key==='profitCoverageRatio'?new Intl.NumberFormat(thai?'th-TH':'en-US',{style:'percent',maximumFractionDigits:2}).format(Number(source[key])):counts?numeric(source[key],counts):key==='expensesMtd'?costBaht(costAmount(source[key])):wholeBaht(source[key])}</dd></div>)}</dl>;
 // R225 B4 (UX-APPLE-LAYOUT-02, decision 10): the Dashboard leads with Remaining to Collect Today, the collected amount and a
 // line, then the status counts (hidden at zero, R102). R227 B1 (owner, 20 December 2026; Archie's spec): the line is today's
 // dues progress only, dueCollected ÷ dues (collection-progress.ts), clamped to 0..1 in the positive colour; the whole percent
 // follows it. Money recovered from Overdue or Long overdue today never moves the bar; it has its own row when there is any.
 // The bar is aria-hidden; the text carries the meaning.
 const counts=(source:any)=>{if(!source)return null;const entries=[['notPaid','Not Paid','ยังไม่ชำระ'],['partiallyPaid','Partially Paid','ชำระบางส่วน'],['overdue','Overdue','เกินกำหนด'],['longOverdue','Long Overdue','เกินกำหนดนาน'],['fullyPaid','Fully Paid','ชำระครบ']].filter(([key])=>source?.[key]!==0&&!(key==='longOverdue'&&source?.[key]===undefined));
  return entries.length>0&&<dl className="dashboard-status-counts" aria-label={t('Collection','การเก็บเงิน')}>{entries.map(([key,en,th])=><div key={key}><dt><span className="status-dot" aria-hidden="true" style={{background:STATUS_COLOURS[key]}}/>{t(en,th)}</dt><dd style={{color:Number(source[key])>0?STATUS_COLOURS[key]:'var(--label)'}}>{numeric(source[key])}</dd></div>)}</dl>};
 const ready=progress!==null&&progress!=='error'?progress:null;
 // The whole percent, rounded down so 100% means all of today's dues are in (a tiny epsilon keeps 0.29 × 100 at 29).
 const floorPercent=(fraction:number)=>Math.floor(fraction*100+1e-9),wholePercent=(fraction:number)=>new Intl.NumberFormat(thai?'th-TH':'en-US',{maximumFractionDigits:0}).format(floorPercent(fraction))+'%';
 // The bar is floored to the same whole percent as the text, so 99.99% never draws a full bar.
 const barPercent=(fraction:number)=>Math.min(100,floorPercent(fraction));
 // R225 B10a item 9 (owner, Will; Echo's final spec, option 3): the card is "Today" in two parts. Received: Total (todayTotal),
 // Profit (gross, todayProfitGross, in the profit colour, with yesterday's as a footnote) and Principal (todayPrincipal), all of the
 // payments dated today without write-off pairs, so Total is Profit plus Principal; ฿0 before any payment. Total and Principal
 // are optional fields: an older API without them shows Profit alone. From ฿1,000,000 the three values drop one size.
 // Today's Dues (R227 B1, owner, 20 December 2026; Archie's spec): Collected (dueCollected, against today's dues) and Left to
 // collect (Remaining to Collect Today) over the bar (dueCollected ÷ dues, 0..1), then "y% of ฿dues due today" ("Nothing due
 // today" without dues, no bar), then its own row for the money recovered from overdue when there is any. Collected is green above ฿0 and in the label
 // colour at ฿0, as the Dashboard's other zeros (Echo UX-R227-B1-02). From 1051 px
 // Received is the left column and Today's Dues the right (2:3); the counts run under both. Today's and Yesterday's profit
 // left Key Figures for it.
 const todayFigure=(key:string,en:string,th:string,value:unknown,note?:React.ReactNode)=>value===undefined?null:<div key={key} className={'dashboard-today-'+key}><dt>{t(en,th)}</dt><dd style={{color:key==='profit'?color('todayProfit',value):undefined}}>{value===null?t('Unavailable','ไม่มีข้อมูล'):wholeBaht(value)}</dd>{note}</div>;
 // R225 B10 D1 (decided): the card's Profit is gross (interest plus late charge), so Total = Profit + Principal: the read's
 // todayProfitGross and yesterdayProfitGross when present (they come with Total and Principal), else the older fields.
 const gross=data?.todayProfitGross!==undefined,profitToday=gross?data.todayProfitGross:data?.todayProfit,profitYesterday=data?.yesterdayProfitGross!==undefined?data.yesterdayProfitGross:data?.yesterdayProfit;
 const received=data&&[data.todayTotal,profitToday,data.todayPrincipal].some(value=>value!==undefined)&&<section className="dashboard-today" aria-labelledby="dashboard-received-title"><h3 id="dashboard-received-title" className="dashboard-part-title">{t('Received','เงินที่ได้รับ')}</h3><dl>
  {todayFigure('total','Total','รวม',data.todayTotal)}
  {todayFigure('profit','Profit','กำไร',profitToday,profitYesterday!==undefined&&profitYesterday!==null&&<dd className="dashboard-today-note">{t('Yesterday','เมื่อวาน')} {wholeBaht(profitYesterday)}</dd>)}
  {todayFigure('principal','Principal','เงินต้น',data.todayPrincipal)}</dl></section>;
 const unavailable=t('Unavailable','ไม่มีข้อมูล'),pending=progress===null?t('Loading…','กำลังโหลด…'):null;
 const collection=<section className="dashboard-lead-progress" aria-labelledby="dashboard-collection-title"><h3 id="dashboard-collection-title" className="dashboard-part-title">{t("Today's Dues",TODAYS_DUES_TH.title)}</h3>
  <div className="dashboard-lead-duo"><div className="dashboard-lead-collected-figure"><span>{t('Collected','เก็บแล้ว')}</span><strong className={!pending&&ready?.dueCollected!=null&&Number(ready.dueCollected)===0?'dashboard-lead-zero':undefined}>{pending??(ready?.dueCollected==null?unavailable:wholeBaht(ready.dueCollected))}</strong></div>
   <div className="dashboard-lead-remaining"><span>{t('Left to collect','เหลือต้องเก็บ')}</span><strong className="dashboard-lead-figure">{pending??(ready?.remaining==null?unavailable:wholeBaht(ready.remaining))}</strong></div></div>
  {ready?.fraction!=null&&<div className="dashboard-progress" aria-hidden="true"><span style={{width:barPercent(ready.fraction)+'%'}}/></div>}
  {ready?.fraction!=null&&ready.dues!=null&&<p className="dashboard-lead-collected">{thai?TODAYS_DUES_TH.percentOf(wholePercent(ready.fraction),wholeBaht(ready.dues)):wholePercent(ready.fraction)+' of '+wholeBaht(ready.dues)+' due today'}</p>}
  {ready?.dues!=null&&ready.fraction==null&&<p className="dashboard-lead-collected">{t('Nothing due today',TODAYS_DUES_TH.nothingDue)}</p>}
  {ready?.recovered!=null&&Number(ready.recovered)>0&&<div className="dashboard-lead-recovered"><span>{t('Recovered from overdue',TODAYS_DUES_TH.recovered)}</span><strong>{wholeBaht(ready.recovered)}</strong></div>}</section>;
 const lead=<div className="dashboard-lead"><h2 id="dashboard-lead-title" className="dashboard-lead-title">{t('Today','วันนี้')}</h2><div className="dashboard-lead-parts">{received}{collection}</div>{counts(data?.collection)}</div>;
 return <section className="borrower-record dashboard-record" aria-label={t('Dashboard','ภาพรวม')}>{error&&<p role="alert">{t('Dashboard unavailable.','ไม่สามารถโหลดภาพรวม')}<button type="button" onClick={()=>void load()}>{t('Retry Dashboard','ลองโหลดภาพรวมอีกครั้ง')}</button></p>}{data&&<>{lead}<section className="dashboard-section"><h2>{t('Key Figures','ตัวเลขสำคัญ')}</h2>{/* R187 (owner): the KPI row held Today's, Yesterday's, this month's and last month's Realized Profit (before write-offs);
   Net Profit and Principal Loss Recognized left it (/api/dashboard still returns them, as Pending Payment Amount since R186). *//* R225 B10a items 4 and 9 (owner, Will): Today's and Yesterday's profit moved to the card's Received today strip; Realized
   Profit MTD (rr.mtd in V132) is the same figure as Operating Income MTD, so it carries that label, Gross profit, and so does
   last month's. */rows({realizedProfitMtd:data.forecast?.realizedProfitMtd,lastMonthRealizedProfit:data.lastMonthRealizedProfit},[['realizedProfitMtd','Gross profit this month','กำไรขั้นต้นเดือนนี้'],['lastMonthRealizedProfit','Gross profit last month','กำไรขั้นต้นเดือนที่แล้ว']])}<h3>{t('Active Loans','สินเชื่อที่ใช้งาน')}</h3>{rows({...data.portfolio,availableCashPool:data.incomeMtd.cashPoolRemaining},[['totalCashPool','Total cash pool','เงินทุนรวม'],['availableCashPool','Available cash pool','เงินทุนที่พร้อมใช้'],['activeLoanProfit','Total profit of outstanding loans','กำไรรวมจากสินเชื่อที่ยังไม่ปิด'],['profitCoverageRatio','Profit coverage','อัตราครอบคลุมเงินต้นด้วยกำไร']])}<section className="dashboard-secondary"><h3>{t('Monthly Forecast','ประมาณการรายเดือน')}</h3><p className="dashboard-note">{t('Before principal write-offs','ก่อนหักหนี้สูญเงินต้น')}</p>{rows(data.forecast,[['expectedDailyInterest','Expected daily interest','ดอกเบี้ยรายวันที่คาดการณ์'],['realizedProfitMtd','Gross profit this month','กำไรขั้นต้นเดือนนี้'],['forecastRemainingInterest','Forecast remaining interest','ประมาณการดอกเบี้ยที่เหลือ'],['projectedMonthlyProfit','Projected monthly profit','ประมาณการกำไรรายเดือน']])}</section>{/* R187 (owner): "Add the all time numbers (profit and write off) in another section of Dashboard, below month forecast".
   The lifetime loss reads ฿0 here (a total of zero is information); a field an older API lacks hides its row. */}<section className="dashboard-secondary"><h3>{t('All Time','ยอดสะสมทั้งหมด')}</h3>{rows({netProfit:data.netProfit,lifetimePrincipalLoss:data.principalLoss},[['netProfit','Net profit','กำไรสุทธิ'],['lifetimePrincipalLoss','Principal loss recognized','หนี้สูญเงินต้นที่รับรู้']])}</section></section><section className="dashboard-section"><h2>{t('Business Cash Held','เงินธุรกิจที่ถืออยู่')}</h2>{data.businessCashHeld.map((account:any,index:number)=><React.Fragment key={account.id}>{(index===0||data.businessCashHeld[index-1].holderId!==account.holderId)&&<h3>{account.holderLabel}</h3>}<dl><dt>{account.label}</dt><dd>{account.currentBalance===null?t('Unavailable','ไม่มีข้อมูล'):wholeBaht(account.currentBalance)}</dd></dl></React.Fragment>)}</section><section className="dashboard-section"><h2>{t('Income This Month','รายได้เดือนนี้')}</h2>{rows(withGrossWriteOffs(data.incomeMtd),[['operatingIncomeMtd','Gross profit this month','กำไรขั้นต้นเดือนนี้'],['expensesMtd','Expenses this month','ค่าใช้จ่ายเดือนนี้'],['principalWriteOffsMtd','Principal write-offs this month','หนี้สูญเงินต้นเดือนนี้'],['principalRecoveriesMtd','Loss recovered this month','หนี้สูญได้รับคืนเดือนนี้'],['netProfitMtd','Net profit this month','กำไรสุทธิเดือนนี้'],['tommyWithdrawnMtd',partners.a,partners.a],['lisaWithdrawnMtd',partners.b,partners.b],['unsettledProfitMtd','Unsettled profit this month','กำไรยังไม่จัดสรรเดือนนี้']])}</section></>}</section>;
}
