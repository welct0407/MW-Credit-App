import {expect,type BrowserContext,type Page} from './fixtures/test';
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
  await view.getByRole('button',{name,exact}).filter({visible:true}).first().click();return 'more';
 }
 const card=page.locator('.card-account-controls').filter({visible:true}).getByRole('button',{name,exact});
 if(await card.count()){await card.first().click();return 'card';}
 const sidebar=page.locator('#live-desktop-navigation');
 const expand=sidebar.getByRole('button',{name:/^(Expand navigation|ขยายเมนู)$/});
 if(!await sidebar.getByRole('button',{name,exact}).filter({visible:true}).count()&&await expand.count())await expand.click();
 await sidebar.getByRole('button',{name,exact}).filter({visible:true}).first().click();return 'sidebar';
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
 await openDestination(page,/^(Sign out|ออกจากระบบ)$/);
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
