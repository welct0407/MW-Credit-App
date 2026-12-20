import {expect,type BrowserContext,type Locator,type Page} from './fixtures/test';
/** R225 B3 (NAV-02): phones and portrait tablets have no menu drawer. A destination is a bottom-bar tab, or a row or
 * control on the More tab; signed out (or blocked) it sits on the card; from 1051 px it is in the sidebar. Opens `name` the
 * way a person would at the current width and returns where it was found. */
export async function openDestination(page:Page,name:string|RegExp):Promise<'tab'|'more'|'card'|'sidebar'> {
 const exact=typeof name==='string',bar=page.locator('nav.live-bottom-nav');
 await settledBar(page);
 if(await bar.isVisible()){
  const tab=bar.getByRole('button',{name,exact});
  if(await tab.count()){await tab.click();return 'tab';}
  const more=bar.getByRole('button',{name:/^(More|เพิ่มเติม)(,|$)/});
  const view=page.locator('section.more-view');if(!await view.isVisible())await more.click();await expect(view).toBeVisible();
  // R225 B9/B10a: More lists the Management sections directly (in the Cash, Partners and Others groups), so "Management" there
  // only shows them.
  if(typeof name==='string'&&/^(Management|การจัดการ)$/.test(name)){await expect(view.locator('nav.more-group-list').first()).toBeVisible();return 'more';}
  await view.getByRole('button',{name,exact}).filter({visible:true}).first().click();return 'more';
 }
 const card=page.locator('.card-account-controls').filter({visible:true}).getByRole('button',{name,exact});
 if(await card.count()){await card.first().click();return 'card';}
 const sidebar=page.locator('#live-desktop-navigation');
 const expand=sidebar.getByRole('button',{name:/^(Expand Navigation|ขยายเมนู)$/});
 if(!await sidebar.getByRole('button',{name,exact}).filter({visible:true}).count()&&await expand.count())await expand.click();
 // R225 B10a: the Cash page and the Management sections are rows of the sidebar's collapsible groups; "Management" opens them all.
 // A row, not a group's toggle: the Partners group holds a Partners row.
 const closed=sidebar.locator('.nav-group-toggle[aria-expanded="false"]'),management=typeof name==='string'&&/^(Management|การจัดการ)$/.test(name);
 const row=sidebar.getByRole('button',{name,exact}).and(sidebar.locator('button:not(.nav-group-toggle)')).filter({visible:true});
 if(management||!await row.count())while(await closed.count())await closed.first().click();
 if(management)return 'sidebar';
 await row.first().click();return 'sidebar';
}
/** Up to 1050 px a signed-in workspace shows the tab bar once the session is ready; a helper called straight after sign-in
 * waits briefly for it rather than reading a card or sidebar that is about to give way. */
async function settledBar(page:Page){
 if(page.viewportSize()!.width<=1050&&await page.locator('.access-blocked,.startup-card').filter({visible:true}).count()===0)await page.locator('nav.live-bottom-nav').waitFor({state:'visible',timeout:5000}).catch(()=>{});
}
/** On a phone, shows the More tab (its rows and the account controls the drawer used to hold); elsewhere does nothing.
 * Returns whether More is showing. */
export async function openMore(page:Page){
 const bar=page.locator('nav.live-bottom-nav'),view=page.locator('section.more-view');
 await settledBar(page);
 if(!await bar.isVisible())return false;
 if(!await view.isVisible())await bar.getByRole('button',{name:/^(More|เพิ่มเติม)(,|$)/}).click();
 await expect(view).toBeVisible();return true;
}
export async function chooseLanguage(page:Page, language:'EN'|'ไทย') {
 await expect(page.locator('.live-body')).toBeVisible();
 await settledBar(page);
 // Signed out, phones show the language choice on the sign-in card (APP-UX-SETTINGS-02). Signed in, a phone's language
 // choice is on the More tab (R225 B3): used there when More is showing (more-tab-independent covers that path). From any
 // other phone screen, going to More would leave that screen (a tab switch resets its search and reloads it), which the
 // old drawer never did; so the helper makes the choice in the sidebar at desktop width and restores the phone width,
 // as chooseLanguagePreservingForm does, keeping the screen and its state.
 const card=await page.locator('.access-language').filter({visible:true}).count()>0,bar=!card&&await page.locator('nav.live-bottom-nav').isVisible();
 const viewport=page.viewportSize()!,detour=bar&&!await page.locator('section.more-view').isVisible();
 if(detour)await page.setViewportSize({...viewport,width:1440});
 try{
  // The collapsed sidebar (an iPad rail kept across the detour) shows the choices behind its Language button.
  const choice=page.getByRole('button',{name:language,exact:true}).filter({visible:true}),toggle=page.getByRole('button',{name:/^(Language|ภาษา)$/}).filter({visible:true});
  if(!card&&!await choice.count()&&await page.locator('.live-body').evaluate(el=>el.classList.contains('nav-collapsed'))&&await toggle.count())await toggle.click();
  await expect(choice).toBeVisible();await choice.click();
  await expect(page.locator('html')).toHaveAttribute('lang',language==='EN'?'en':'th');
 }finally{if(detour)await page.setViewportSize(viewport);}
}
/** Signs out the way a person would: the More tab on a phone, the card when the workspace is blocked, else the sidebar. */
export async function signOut(page:Page) {
 await openDestination(page,/^(Sign Out|ออกจากระบบ)$/);
 // R225 B6 (UX-R225-B6-20): Sign Out asks first in an action sheet; its red Sign Out confirms.
 const sheet=page.locator('dialog.action-sheet');await expect(sheet).toBeVisible();await sheet.locator('.action-sheet-destructive').click();
}
// Responsive retained-form harness: use the real desktop language control while
// the same form stays mounted, then restore narrow geometry. This does not claim
// that mobile forms expose a language/menu action beside their global Back.
export async function chooseLanguagePreservingForm(page:Page, language:'EN'|'ไทย') {
 const viewport=page.viewportSize()!;
 const fields=()=>page.locator('main input,main textarea,main select').evaluateAll(elements=>elements.map(element=>{
  const field=element as HTMLInputElement;return {value:field.value,checked:field.checked};
 }));
 const before=await fields();
 if(viewport.width<=1050)await page.setViewportSize({...viewport,width:1440});
 try {await chooseLanguage(page,language);await expect.poll(fields).toEqual(before);}
 finally {if(viewport.width<=1050)await page.setViewportSize(viewport);}
}

// Controlled responsive auth harness: retain the active child/request while
// using the real desktop sign-out control; Back must not cancel it first.
export async function signOutPreservingActiveChild(page:Page) {
 const viewport=page.viewportSize()!;
 if(viewport.width<=1050)await page.setViewportSize({...viewport,width:1440});
 try {await signOut(page);}
 finally {if(viewport.width<=1050)await page.setViewportSize(viewport);}
}

// R062 language choices persist through GET /api/preferences and a
// preference.update command. Harnesses without that API model the preference
// service here; other operation POSTs fall through to the harness's own routes.
export async function routeSyntheticPreferences(target:Page|BrowserContext,origin='https://mw-credit-app-command-dev-test.run.app'){
 const writes:any[]=[];let item:any={id:'synthetic-preference-partner',version:'0'.repeat(63)+'1',language:'English',statementAccountId:null,statementDate:null};
 await target.route(origin+'/api/preferences',r=>r.fulfill({json:{ok:true,item,accounts:[],dates:[]}}));
 await target.route(origin+'/api/operations',r=>{const command=r.request().method()==='POST'?r.request().postDataJSON():null;if(command?.operation!=='preference.update')return r.fallback();writes.push(command);item={...item,...command.inputs,version:(writes.length+1).toString(16).padStart(64,'0')};return r.fulfill({json:{kind:'recorded',originalOutcome:{status:'applied'}}})});
 // The app reconciles a recorded request through GET /api/operations/{id}; an unrelated body there keeps the preference pending and the language controls blocked.
 await target.route(origin+'/api/operations/*',r=>{const id=new URL(r.request().url()).pathname.split('/').at(-1);if(r.request().method()!=='GET'||!writes.some(command=>command.requestId===id))return r.fallback();return r.fulfill({json:{ok:true,kind:'recorded',originalOutcome:{status:'applied',code:null,result:null}}})});
 return writes;
}
/** R188 (owner): Payments left the phone's bottom bar; R225 B3 put it on the More tab. The sidebar and the tablet rail
 * keep it. */
export async function openPayments(page:Page) {
 await openDestination(page,'Payments');
}
/** R225 B4 (decision 8): under 1051 px Receive Payment opens as a sheet (a modal dialog); from 1051 px it is the pane. */
export const paymentInSheet=(page:Page)=>page.viewportSize()!.width<1051;
/** Leaves Receive Payment the way a person would, keeping any draft: the sheet's Cancel (R228 B4: with input it asks first,
 * and Keep Draft leaves), or the pane's header Back. Both run the same onBack. */
export async function leavePayment(page:Page){
 if(!paymentInSheet(page)){await page.getByRole('button',{name:'Back to Collection',exact:true}).click();return}
 const sheet=page.locator('dialog.payment-sheet'),keep=page.locator('dialog.action-sheet').getByRole('button',{name:/^(Keep Draft|เก็บร่างไว้)$/});
 await sheet.locator('.sheet-bar-leading > button.sheet-bar-button',{hasText:/^(Cancel|ยกเลิก)$/}).click();
 await expect.poll(async()=>await keep.isVisible()||!await sheet.isVisible()).toBe(true);
 if(await keep.isVisible())await keep.click();
}
/** R225 B5 (UX-R225-B4-10): from Review back to the entry: the sheet bar's Back (the sheet's Review has no Edit), or the pane's Edit. */
export async function editPayment(page:Page){
 if(paymentInSheet(page))await page.locator('dialog.payment-sheet .sheet-bar').getByRole('button',{name:'Back',exact:true}).click();
 else await page.getByRole('button',{name:'Edit',exact:true}).click();
}
/** R225 B4 (decision 9): a posted payment. In the sheet the Payment Saved moment is the one confirmation and Done closes it
 * (unless `keepOpen`, to read the result's details first), back on the borrower; the pane returns to Collection, with the
 * "Payment received" banner (`banner`) or the board list. */
export async function paymentPosted(page:Page,pane:'board'|'banner'='board',{keepOpen=false}:{keepOpen?:boolean}={}){
 if(paymentInSheet(page)){const sheet=page.locator('dialog.payment-sheet');await expect(sheet.locator('.payment-saved.is-posted')).toContainText('Payment Saved');await expect(page.locator('.payment-success')).toHaveCount(0);
  if(!keepOpen)await paymentDone(page);return;}
 if(pane==='banner')await expect(page.locator('.payment-success')).toContainText('Payment received');
 else await expect(page.getByRole('region',{name:'Collection borrower list',exact:true})).toBeVisible();
}
/** Where Receive Payment's own content is: the sheet under 1051 px (the borrower stays mounted, inert, behind it), else the page. */
export const paymentScope=(page:Page):Page|Locator=>paymentInSheet(page)?page.locator('dialog.payment-sheet'):page;
/** A finished payment (posted or saved on this device): the sheet's Done closes it; the pane has no Done and needs nothing. */
export async function paymentDone(page:Page){
 if(!paymentInSheet(page))return;
 const sheet=page.locator('dialog.payment-sheet');await sheet.getByRole('button',{name:'Done',exact:true}).click();await expect(sheet).toHaveCount(0);
}
/** Under 1051 px the sheet rises in (420 ms): wait until its animation ends before measuring what is in it. */
export async function sheetSettled(page:Page){
 if(!paymentInSheet(page))return;
 await page.locator('dialog.payment-sheet').evaluate(dialog=>Promise.all(dialog.getAnimations().map(animation=>animation.finished)));
}
/** R225 B6: a page or record opened from a row pushes in (420 ms; the live page slides from the right). Wait until the motion
 * has ended, and one more frame, before measuring where things are on the page. */
export async function navSettled(page:Page){
 await expect(page.locator('[data-nav-layer]')).toHaveCount(0);await expect(page.locator('html')).not.toHaveAttribute('data-nav-motion',/./);
 await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
}
/** A payment saved on this device: the sheet's result (UX-R225-B4-03: its own title, "Will sync when connected" above Done)
 * under 1051 px, else the pane's status line. */
export async function paymentQueued(page:Page){
 if(paymentInSheet(page)){const sheet=page.locator('dialog.payment-sheet');await expect(sheet.getByRole('heading',{name:'Saved on This Device',exact:true})).toBeVisible();await expect(sheet.locator('.payment-saved-sync')).toHaveText('Will sync when connected');return}
 await expect(page.getByText('Saved on this device. Will sync when connected.',{exact:true})).toBeVisible();
}
/** UX-R225-B7-01: the contrast of a control's label on what is drawn behind it: its own fill and every translucent fill
 * up its ancestors, composited down to the first opaque one (else the page, else white). Reads rgb(a) and color(srgb …). */
export async function labelContrast(target:Locator):Promise<number>{
 // Measure the settled colours: a scheme switch starts the button's .15 s colour/fill transition (UX-R225-B7-01 probe read 1.5 mid-fade, 8.9 settled).
 return target.evaluate(async el=>{
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const fades:Animation[]=[];for(let node:Element|null=el;node;node=node.parentElement)fades.push(...node.getAnimations().filter(a=>a instanceof CSSTransition));await Promise.all(fades.map(a=>a.finished.catch(()=>null)));
  const parse=(value:string):number[]|null=>{let m=value.match(/^rgba?\(([^)]+)\)$/);if(m){const p=m[1].split(/[\s,/]+/).filter(Boolean).map(Number);return [p[0],p[1],p[2],p[3]??1]}
   m=value.match(/^color\(srgb ([^)]+)\)$/);if(m){const p=m[1].split(/[\s/]+/).filter(Boolean).map(Number);return [p[0]*255,p[1]*255,p[2]*255,p[3]??1]}return null};
  const over=(top:number[],under:number[])=>[0,1,2].map(i=>top[i]*top[3]+under[i]*(1-top[3])).concat(1);
  const layers:number[][]=[];for(let node:Element|null=el;node;node=node.parentElement){const fill=parse(getComputedStyle(node).backgroundColor);if(fill&&fill[3]>0){layers.push(fill);if(fill[3]>=1)break}}
  let ground=parse(getComputedStyle(document.documentElement).backgroundColor);if(!ground||ground[3]<1)ground=[255,255,255,1];
  for(const layer of layers.reverse())ground=over(layer,ground);
  const text=over(parse(getComputedStyle(el).color)!,ground);
  const luminance=(c:number[])=>{const [r,g,b]=c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
  const a=luminance(text),b=luminance(ground);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
 });
}
/** R225 B8 (Echo's spec 3): Edit Loan, Generate Charges, Default Loan (or Undo Default Loan) and Delete Loan are rows of the
 * loan's "···" menu: in the bar under 1051 px, in the loan heading from 1051 px. */
const loanMenuName=/^(More Loan Actions|การดำเนินการเพิ่มเติมของสินเชื่อ)$/;
export const loanMenuButton=(page:Page)=>page.getByRole('button',{name:loanMenuName}).filter({visible:true});
export const loanMenu=(page:Page)=>page.getByRole('dialog',{name:loanMenuName});
/** Opens the loan menu (unless it is open) and returns its row `name`. */
export async function loanMenuRow(page:Page,name:string|RegExp){
 if(!await loanMenu(page).isVisible())await loanMenuButton(page).click();
 await expect(loanMenu(page)).toBeVisible();return loanMenu(page).getByRole('button',{name,exact:typeof name==='string'});
}
/** Chooses a loan menu row (the sheet closes first, then the action runs). */
export async function chooseLoanAction(page:Page,name:string|RegExp){await (await loanMenuRow(page,name)).click()}
/** Closes the loan menu with Cancel when it is open. */
export async function closeLoanMenu(page:Page){
 if(!await loanMenu(page).isVisible())return;
 await loanMenu(page).getByRole('button',{name:/^(Cancel|ยกเลิก)$/}).click();await expect(loanMenu(page)).toBeHidden();
}
/** R225 B8 (owner): an Instagram chat button (R158, R161) in glass, in dark and then light: the DM pink or the group blue (UX-R225-B8-01) as
 * before; its own colour as a low-alpha fill; no border, the glass edge (and the DM's pink ring in light); round as an icon
 * or a 22 px capsule with its label; 44 px or more; the icon or label at 4.5:1 or better on its fill. Ends in light. */
export async function expectChatGlass(link:Locator,kind:'dm'|'group',form:'icon'|'label'){
 const page=link.page(),rgb=(value:string)=>{let m=value.match(/^rgba?\(([^)]+)\)$/);if(m){const p=m[1].split(/[\s,/]+/).filter(Boolean).map(Number);return [p[0],p[1],p[2],p[3]??1]}m=value.match(/^color\(srgb ([^)]+)\)$/);if(m){const p=m[1].split(/[\s/]+/).filter(Boolean).map(Number);return [p[0]*255,p[1]*255,p[2]*255,p[3]??1]}throw Error('colour '+value)};
 for(const scheme of ['dark','light'] as const){
  await page.emulateMedia({colorScheme:scheme});const contrast=await labelContrast(link);
  const look=await link.evaluate(node=>{const s=getComputedStyle(node),box=node.getBoundingClientRect();return {color:s.color,fill:s.backgroundColor,border:s.borderTopWidth,radius:s.borderTopLeftRadius,shadow:s.boxShadow,width:box.width,height:box.height}});
  const where=`${kind} ${form} ${scheme}`,colour=rgb(look.color),fill=rgb(look.fill);
  if(kind==='dm')expect(look.color,where).toBe(scheme==='light'?'rgb(199, 21, 133)':'rgb(255, 122, 200)');
  /* UX-R225-B8-01: the group link is its own blue again (as up to R224), not the tint. */
  else expect(look.color,where).toBe(scheme==='light'?'rgb(11, 87, 208)':'rgb(108, 176, 255)');
  expect(fill[3],where+' fill alpha').toBeGreaterThan(0);expect(fill[3],where+' fill alpha').toBeLessThanOrEqual(.2);
  for(const channel of [0,1,2])expect(Math.abs(fill[channel]-colour[channel]),where+' fill is the button colour').toBeLessThanOrEqual(1.5);
  expect(look.border,where).toBe('0px');expect(look.radius,where).toBe(form==='icon'?'50%':'22px');expect(look.shadow,where+' glass edge').toContain('inset');
  if(kind==='dm'&&scheme==='light')expect(look.shadow,where+' pink ring').toContain('rgb(240, 179, 214)');
  expect(look.width,where).toBeGreaterThanOrEqual(43.5);expect(look.height,where).toBeGreaterThanOrEqual(43.5);
  expect(contrast,where+' contrast').toBeGreaterThanOrEqual(4.5);
 }
 /* Chase L2: under Increase Contrast the fill is the solid cell for the DM pink and the group blue alike. */
 await page.emulateMedia({contrast:'more'});
 try{
  await expect.poll(()=>link.evaluate(node=>getComputedStyle(node).backgroundColor),{message:`${kind} ${form} Increase Contrast: solid cell fill`}).toBe('rgb(255, 255, 255)');
  expect(await labelContrast(link),`${kind} ${form} Increase Contrast contrast`).toBeGreaterThanOrEqual(4.5);
 }finally{await page.emulateMedia({contrast:null})}
}
