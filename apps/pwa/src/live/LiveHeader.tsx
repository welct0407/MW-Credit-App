import type {ReactNode} from 'react';
import type {ManagementSection} from '../ManagementWorkspace';
// APP-ARCH-06: live shell header pieces extracted from live-main.tsx without behaviour change.
// R129: Referrers (business workspace only, beside Borrowers, not frequent).
// R188 (owner, 27 November 2026): "I hardly use the payment page in the bottom buttons. Let's move it to menu, leave only 4 at
// the bottom": Payments is not frequent, so the phone bar keeps four and the drawer lists it first (it stays in the sidebar).
// R225 B3 (UX-APPLE-NAV-02, decision 5): the phone tab bar holds at most five tabs: Dashboard, Collection, Borrowers, then Chat or
// Review when enabled, then More. More lists the other routes; from 1051 px the sidebar lists every route and there is no More.
// R225 B5 (owner, Will; reverses decision 5 for reviewers): when both are enabled Review is the tab (with its count) and Chat is
// the first More row (chatInMore); a user who is not a reviewer keeps the Chat tab.
export type LiveView='borrowers'|'collection'|'expenses'|'referrers'|'cash'|'dashboard'|'upcoming'|'loans'|'payments'|'management'|'notifications'|'about'|'chat'|'review'|'more';
type Translate=(en:string,th:string)=>string;
export const managementViews=[{id:'partners',en:'Partners',th:'หุ้นส่วน',icon:'partners'},{id:'cash-accounts',en:'Cash Accounts',th:'บัญชีเงินสด',icon:'accounts'},{id:'cash-position',en:'Cash Position',th:'สถานะเงินสด',icon:'cash-position'},{id:'contributions',en:'Contributions',th:'เงินลงทุน',icon:'contributions'},{id:'settlements',en:'Settlements',th:'การจัดสรรกำไร',icon:'settlements'},{id:'assessments',en:'Loan Assessments',th:'ประเมินสินเชื่อ',icon:'assessments'},{id:'analytics',en:'Analytics',th:'การวิเคราะห์',icon:'analytics'}] as const;
export const workspaceViews = [{id:'dashboard',en:'Dashboard',th:'ภาพรวม',icon:'dashboard',frequent:true},{id:'collection',en:'Collection',th:'งานติดตาม',icon:'collection',frequent:true},{id:'payments',en:'Payments',th:'รายการรับชำระ',icon:'history',frequent:false},{id:'borrowers',en:'Borrowers',th:'ผู้กู้',icon:'borrowers',frequent:true},{id:'referrers',en:'Referrers',th:'ผู้แนะนำ',icon:'referrers',frequent:false},{id:'expenses',en:'Expenses',th:'ค่าใช้จ่าย',icon:'expenses',frequent:false},{id:'upcoming',en:'Upcoming Charges',th:'รายการเรียกเก็บล่วงหน้า',icon:'upcoming',frequent:false},{id:'cash',en:'Cash',th:'เงินสด',icon:'cash',frequent:false},{id:'management',en:'Management',th:'การจัดการ',icon:'management',frequent:false},{id:'chat',en:'Chat',th:'แชท',icon:'chat',frequent:true},{id:'review',en:'Review',th:'ตรวจสลิป',icon:'review',frequent:true}] as const;
export const moreRoute={id:'more',en:'More',th:'เพิ่มเติม',icon:'more',frequent:true} as const;
export type NavigationRoute=typeof workspaceViews[number]|typeof moreRoute;
/** R202: the routes one navigation place shows. Business pages need the business workspace, Chat a chat origin, and Review a
 * reviewer. Desktop (sidebar) shows every allowed route. R225 B3/B5: the phone tab bar shows the frequent routes, Chat only when
 * the user is not also a reviewer (Review takes the tab), then More; More lists the rest, Chat first when it left the tab bar. */
const BUSINESS_ROUTES:readonly string[]=['expenses','referrers','cash','dashboard','upcoming','loans','payments','management'];
export function visibleRoutes(location:'desktop'|'mobile-bottom'|'more',{businessWorkspace,chat,reviewer}:{businessWorkspace:boolean;chat:boolean;reviewer:boolean}):NavigationRoute[]{
 const allowed=workspaceViews.filter(route=>(!BUSINESS_ROUTES.includes(route.id)||businessWorkspace)&&(route.id!=='chat'||chat)&&(route.id!=='review'||reviewer));
 if(location==='desktop')return allowed;
 const chatInMore=chat&&reviewer;
 if(location==='mobile-bottom')return [...allowed.filter(route=>route.frequent&&!(chatInMore&&route.id==='chat')),moreRoute];
 return [...allowed.filter(route=>chatInMore&&route.id==='chat'),...allowed.filter(route=>!route.frequent)];
}
/** The routes a More row opens: a destination opened from More keeps the More tab selected. */
export function moreDestination(view:LiveView,options:{businessWorkspace:boolean;chat:boolean;reviewer:boolean}){return view==='notifications'||view==='about'||visibleRoutes('more',options).some(route=>route.id===view)}
/** Header title for the current workspace view. */
export function liveTitle(view:LiveView,managementSection:ManagementSection,t:Translate):string{
 return view==='management'?t(managementViews.find(item=>item.id===managementSection)?.en??'Management',managementViews.find(item=>item.id===managementSection)?.th??'การจัดการ'):view==='loans'?t('Loans','สินเชื่อ'):view==='payments'?t('Payments','รายการรับชำระ'):view === 'collection' ? t('Collection', 'งานติดตาม') : view==='expenses'?t('Expenses','ค่าใช้จ่าย'):view==='referrers'?t('Referrers','ผู้แนะนำ'):view==='cash'?t('Cash','เงินสด'):view==='upcoming'?t('Upcoming Charges','รายการเรียกเก็บล่วงหน้า'):view==='notifications'?t('Notifications','การแจ้งเตือน'):view==='about'?t('About','เกี่ยวกับ'):view==='chat'?t('Chat','แชท'):view==='review'?t('Review','ตรวจสลิป'):view==='dashboard'?t('Dashboard','ภาพรวม'):view==='more'?t('More','เพิ่มเติม'):t('Borrowers', 'ผู้กู้');
}
/** The bar title. R225 B3: the h1 keeps today's accessible names; on a child screen that names its record (HeaderBack barTitle)
 * the bar shows that name instead and the h1 stays for assistive technology only. tag is the DEV tag on top-level screens.
 * B5 (UX-R225-B3-07): child marks a pushed screen (a Back button in the bar); under 1051 px its logo is hidden. */
export function LiveBrand({logo,title,query,alt,recordTitle,tag,child=false}:{logo:string;title:string;query:string;alt:string;recordTitle?:string;tag?:ReactNode;child?:boolean}){
 const full=title+(query?' · '+query:'');
 return <div className={'live-brand'+(child?' is-child':'')}><img className="brand-logo" src={logo} alt={alt} /><div className="live-bar-title"><h1 className={recordTitle?'visually-hidden':undefined} title={full}>{full}</h1>{recordTitle&&<span className="live-record-title" aria-hidden="true" title={recordTitle}>{recordTitle}</span>}{!recordTitle&&tag}</div></div>;
}
