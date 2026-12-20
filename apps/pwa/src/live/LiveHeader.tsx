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
export const managementViews=[{id:'partners',en:'Partners',th:'หุ้นส่วน',icon:'partners'},{id:'cash-accounts',en:'Cash Accounts',th:'บัญชีเงินสด',icon:'accounts'},{id:'cash-position',en:'Cash Movement',th:'การเคลื่อนไหวเงินสด',icon:'cash-position'},{id:'contributions',en:'Contributions',th:'เงินลงทุน',icon:'contributions'},{id:'settlements',en:'Settlements',th:'การจัดสรรกำไร',icon:'settlements'},{id:'assessments',en:'Loan Assessments',th:'ประเมินสินเชื่อ',icon:'assessments'},{id:'analytics',en:'Analytics',th:'การวิเคราะห์',icon:'analytics'}] as const;
export const workspaceViews = [{id:'dashboard',en:'Dashboard',th:'ภาพรวม',icon:'dashboard',frequent:true},{id:'collection',en:'Collection',th:'งานติดตาม',icon:'collection',frequent:true},{id:'payments',en:'Payments',th:'รายการรับชำระ',icon:'history',frequent:false},{id:'borrowers',en:'Borrowers',th:'ผู้กู้',icon:'borrowers',frequent:true},{id:'referrers',en:'Referrers',th:'ผู้แนะนำ',icon:'referrers',frequent:false},{id:'expenses',en:'Expenses',th:'ค่าใช้จ่าย',icon:'expenses',frequent:false},{id:'upcoming',en:'Upcoming Charges',th:'รายการเรียกเก็บล่วงหน้า',icon:'upcoming',frequent:false},{id:'cash',en:'Cash Dashboard',th:'ภาพรวมเงินสด',icon:'cash',frequent:false},{id:'management',en:'Management',th:'การจัดการ',icon:'management',frequent:false},{id:'chat',en:'Chat',th:'แชท',icon:'chat',frequent:true},{id:'review',en:'Review',th:'ตรวจสลิป',icon:'review',frequent:true}] as const;
export const moreRoute={id:'more',en:'More',th:'เพิ่มเติม',icon:'more',frequent:true} as const;
export type NavigationRoute=typeof workspaceViews[number]|typeof moreRoute;
/** R202: the routes one navigation place shows. Business pages need the business workspace, Chat a chat origin, and Review a
 * reviewer. R225 B3/B5: the phone tab bar shows the frequent routes, Chat only when the user is not also a reviewer (Review
 * takes the tab), then More; More lists the rest, Chat first when it left the tab bar. R228 B3 (owner, 20 December 2026: the
 * sidebar follows the iPhone order exactly): Desktop (the sidebar) is the tab bar without More, then More's list, from this one
 * source, so the two orders cannot drift. */
const BUSINESS_ROUTES:readonly string[]=['expenses','referrers','cash','dashboard','upcoming','loans','payments','management'];
export function visibleRoutes(location:'desktop'|'mobile-bottom'|'more',{businessWorkspace,chat,reviewer}:{businessWorkspace:boolean;chat:boolean;reviewer:boolean}):NavigationRoute[]{
 const options={businessWorkspace,chat,reviewer};
 if(location==='desktop')return [...visibleRoutes('mobile-bottom',options).filter(route=>route.id!=='more'),...visibleRoutes('more',options)];
 const allowed=workspaceViews.filter(route=>(!BUSINESS_ROUTES.includes(route.id)||businessWorkspace)&&(route.id!=='chat'||chat)&&(route.id!=='review'||reviewer));
 const chatInMore=chat&&reviewer;
 if(location==='mobile-bottom')return [...allowed.filter(route=>route.frequent&&!(chatInMore&&route.id==='chat')),moreRoute];
 return [...allowed.filter(route=>chatInMore&&route.id==='chat'),...allowed.filter(route=>!route.frequent)];
}
/** R225 B10a (owner, Will): the Cash page and the Management sections are listed in groups, in More (a section title over each
 * inset group) and in the sidebar (one collapsible group each): Cash (Cash Dashboard, the Cash page; Cash Accounts; Cash
 * Movement, the Cash Position section), Partners (Partners, Settlements, Contributions) and Others (Loan Assessments,
 * Analytics). Referrers, Expenses and Upcoming Charges stay ungrouped. View and section ids do not change. */
export const navigationGroups=[{id:'cash',en:'Cash',th:'เงินสด',icon:'cash-group',items:['cash','cash-accounts','cash-position']},{id:'partners',en:'Partners',th:'หุ้นส่วน',icon:'partners-group',items:['partners','settlements','contributions']},{id:'others',en:'Others',th:'อื่น ๆ',icon:'management',items:['assessments','analytics']}] as const;
export type NavigationGroupId=typeof navigationGroups[number]['id'];
export type NavigationEntry={kind:'route';route:NavigationRoute}|{kind:'section';section:typeof managementViews[number]};
export type NavigationGroup={id:NavigationGroupId;en:string;th:string;icon:typeof navigationGroups[number]['icon'];entries:NavigationEntry[]};
export type NavigationItem={kind:'route';route:NavigationRoute}|{kind:'group';group:NavigationGroup};
/** Lays out one navigation place's routes (visibleRoutes): the Cash route and the Management sections leave the flat list for
 * their groups, which stand where the first of them stood. `sections` says whether the Management sections may show here (More
 * also needs the workspace ready with command access); they need the Management route too. Access rules are visibleRoutes';
 * a group with no visible rows is not shown. */
export function navigationLayout(routes:readonly NavigationRoute[],sections:boolean):NavigationItem[]{
 const management=sections&&routes.some(route=>route.id==='management');
 const groups:NavigationGroup[]=navigationGroups.map(group=>({id:group.id,en:group.en,th:group.th,icon:group.icon,entries:group.items.flatMap((id):NavigationEntry[]=>{
  const route=routes.find(route=>route.id===id);if(route)return [{kind:'route',route}];
  const section=management?managementViews.find(item=>item.id===id):undefined;return section?[{kind:'section',section}]:[];
 })})).filter(group=>group.entries.length>0);
 const items:NavigationItem[]=[];let placed=false;
 for(const route of routes){
  if(route.id!=='cash'&&route.id!=='management'){items.push({kind:'route',route});continue}
  if(!placed)items.push(...groups.map(group=>({kind:'group' as const,group})));placed=true;
 }
 return items;
}
/** R228 B3 (Echo UX-R228-B3-01): the sidebar's "Accounts to Confirm" row stands where More has it, after Upcoming Charges and
 * before the Cash group, for reviewers and everyone else. Returns the index of the item it follows: Upcoming Charges, else the
 * last route before the groups (without the business workspace); -1 when there is none. The row's own access rule is the
 * caller's. */
export function accountsToConfirmAfter(items:readonly NavigationItem[]):number{
 const upcoming=items.findIndex(item=>item.kind==='route'&&item.route.id==='upcoming');if(upcoming>=0)return upcoming;
 const group=items.findIndex(item=>item.kind==='group');
 for(let index=(group<0?items.length:group)-1;index>=0;index--)if(items[index].kind==='route')return index;
 return -1;
}
/** The group that holds the current page (the Cash page or a Management section), if any: the sidebar opens it. */
export function navigationGroupOf(view:LiveView,managementSection:ManagementSection):NavigationGroupId|null{
 const id=view==='cash'?'cash':view==='management'&&managementSection!=='cash'?managementSection:null;
 return id?navigationGroups.find(group=>(group.items as readonly string[]).includes(id))?.id??null:null;
}
/** The routes a More row opens: a destination opened from More keeps the More tab selected. */
export function moreDestination(view:LiveView,options:{businessWorkspace:boolean;chat:boolean;reviewer:boolean}){return view==='notifications'||view==='about'||visibleRoutes('more',options).some(route=>route.id===view)}
/** Header title for the current workspace view. */
export function liveTitle(view:LiveView,managementSection:ManagementSection,t:Translate):string{
 return view==='management'?t(managementViews.find(item=>item.id===managementSection)?.en??'Management',managementViews.find(item=>item.id===managementSection)?.th??'การจัดการ'):view==='loans'?t('Loans','สินเชื่อ'):view==='payments'?t('Payments','รายการรับชำระ'):view === 'collection' ? t('Collection', 'งานติดตาม') : view==='expenses'?t('Expenses','ค่าใช้จ่าย'):view==='referrers'?t('Referrers','ผู้แนะนำ'):view==='cash'?t('Cash Dashboard','ภาพรวมเงินสด'):view==='upcoming'?t('Upcoming Charges','รายการเรียกเก็บล่วงหน้า'):view==='notifications'?t('Notifications','การแจ้งเตือน'):view==='about'?t('About','เกี่ยวกับ'):view==='chat'?t('Chat','แชท'):view==='review'?t('Review','ตรวจสลิป'):view==='dashboard'?t('Dashboard','ภาพรวม'):view==='more'?t('More','เพิ่มเติม'):t('Borrowers', 'ผู้กู้');
}
/** The bar title. R225 B3: the h1 keeps today's accessible names; on a child screen that names its record (HeaderBack barTitle)
 * the bar shows that name instead and the h1 stays for assistive technology only.
 * B5 (UX-R225-B3-07): child marks a pushed screen (a Back button in the bar); under 1051 px its logo is hidden. */
export function LiveBrand({logo,title,query,alt,recordTitle,child=false}:{logo:string;title:string;query:string;alt:string;recordTitle?:string;child?:boolean}){
 const full=title+(query?' · '+query:'');
 return <div className={'live-brand'+(child?' is-child':'')}><img className="brand-logo" src={logo} alt={alt} /><div className="live-bar-title"><h1 className={recordTitle?'visually-hidden':undefined} title={full}>{full}</h1>{recordTitle&&<span className="live-record-title" aria-hidden="true" title={recordTitle}>{recordTitle}</span>}</div></div>;
}
