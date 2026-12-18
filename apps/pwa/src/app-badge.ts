/** R225 B10a (owner, Will; Archie's option A): the app icon badge shows the Review count while the app is open. Feature-detected
 * (installed Chromium PWAs on a computer; on iPhone and iPad only for a Home Screen app that already has notification
 * permission), so no permission prompt and no service change. Set from the count each time the Review list is read; cleared
 * at zero and on sign-out. A browser that refuses (NotAllowedError) is ignored: the badge is a hint, never a failure. No
 * imports, so the unit test loads it alone with a fake navigator. */
export type BadgeNavigator={setAppBadge?:(contents?:number)=>Promise<void>;clearAppBadge?:()=>Promise<void>};
export type BadgeResult='set'|'cleared'|'unsupported';

const quiet=(run:()=>Promise<void>|undefined)=>{try{const pending=run();if(pending&&typeof pending.catch==='function')pending.catch(()=>{})}catch{/* refused: ignored */}};

export function syncAppBadge(count:number,target:BadgeNavigator|undefined=(globalThis as {navigator?:BadgeNavigator}).navigator):BadgeResult{
 if(!target||typeof target.setAppBadge!=='function')return 'unsupported';
 const value=Number.isFinite(count)?Math.max(0,Math.floor(count)):0;
 if(value>0){quiet(()=>target.setAppBadge?.(value));return 'set'}
 if(typeof target.clearAppBadge==='function')quiet(()=>target.clearAppBadge?.());else quiet(()=>target.setAppBadge?.(0));
 return 'cleared';
}
