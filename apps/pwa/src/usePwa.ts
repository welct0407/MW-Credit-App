import {appUpdateSafe,useAppUpdateSafe} from './app-update-safety';
import {applicationEnvironment,canonicalAppOrigin} from './environment';
import {BAR_ENVIRONMENT_ATTRIBUTE,THEME_ATTRIBUTE,barColour,environmentBarColour} from './theme-colour';
import { useEffect, useRef, useState } from 'react';

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

// No test hostname override is shipped. The worker can be tested by a separate harness.
const canonical = import.meta.env.PROD && applicationEnvironment !== 'synthetic'
  && location.origin === canonicalAppOrigin;

/** The installed window's title bar colour (the theme-color meta; applyThemeColour keeps it in step). R237: live-main.tsx calls this while
 * the entry module runs, before DOMContentLoaded, and not from a React effect. Chrome repaints the window at DOMContentLoaded, with the
 * manifest colour (raspberry in PROD) when there is no meta yet; a meta added between that moment and the first frame is not painted
 * when it equals the colour of the page before the reload, so after an app update the bar stayed in the manifest colour (Windows). */
export function startTitleBar() {
  if (!canonical || document.querySelector('meta[name="theme-color"]')) return;
  const theme = document.createElement('meta'); theme.name = 'theme-color';
  theme.setAttribute(BAR_ENVIRONMENT_ATTRIBUTE, environmentBarColour(applicationEnvironment));
  theme.content = barColour(document.documentElement.getAttribute(THEME_ATTRIBUTE), applicationEnvironment);
  document.head.append(theme);
}

export function usePwa() {
  const safe=useAppUpdateSafe();
  const [resumeTick,setResumeTick]=useState(0),[retryPending,setRetryPending]=useState(false);
  const checkUpdateRef=useRef<(force?:boolean)=>void>(()=>{});
  const canReload=()=>appUpdateSafe()&&document.visibilityState==='visible';
  // APP-UX-SETTINGS-04: a reload the user asked for keeps "Updating app…" visible for at least 1.5 s and rechecks safety before it happens.
  const requestedAt=useRef<number|null>(null);
  const reload=()=>{if(!canReload())return false;const go=()=>{try{const page=document.querySelector<HTMLElement>('main[data-workspace]');if(page)sessionStorage.setItem('mw-app-update-navigation',JSON.stringify({view:page.dataset.workspace,management:page.dataset.managementSection}));sessionStorage.setItem('mw-app-updated','1')}catch{/* Navigation restoration is optional. */}location.reload()};const wait=requestedAt.current===null?0:Math.max(0,1500-(performance.now()-requestedAt.current));if(!wait){go();return true}setReloading(true);setTimeout(()=>{if(canReload()){go();return}setReloading(false);requestedAt.current=null;setReloadAvailable(true)},wait);return true};
  useEffect(()=>{const resume=()=>setResumeTick(value=>value+1);window.addEventListener('focus',resume);window.addEventListener('pageshow',resume);document.addEventListener('visibilitychange',resume);return()=>{window.removeEventListener('focus',resume);window.removeEventListener('pageshow',resume);document.removeEventListener('visibilitychange',resume)}},[]);

  const [startup,setStartup]=useState<'checking'|'upgrading'|'ready'|'error'|'offline'>(canonical?(navigator.onLine?'checking':'offline'):'ready');
  const [attempt,setAttempt]=useState(0);
  const startupReload=useRef(false);
  const [installPrompt, setInstallPrompt] = useState<InstallEvent | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [reloadAvailable, setReloadAvailable] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [activating, setActivating] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [dismissed, setDismissed] = useState<ServiceWorker|'reload'|null>(null);
  const chosenActivation = useRef<ServiceWorker | null>(null);
  const activationCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => { activationCleanup.current?.(); chosenActivation.current = null; }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one startup check per attempt (attempt is the retry trigger); reload is recreated every render
  useEffect(() => {
    if (!canonical) return;
    if(!appUpdateSafe()){setRetryPending(true);return;}
    if(!navigator.onLine){setStartup('offline');return;}
    setStartup('checking');startupReload.current=false;
    const manifest = document.createElement('link'); manifest.rel = 'manifest'; manifest.href = '/manifest.webmanifest';
    const touch = document.createElement('link'); touch.rel = 'apple-touch-icon'; touch.href = '/icons/apple-touch-icon.png';
    document.head.append(manifest, touch);
    const display = matchMedia('(display-mode: standalone)');
    const checkDisplay = () => setStandalone(display.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    checkDisplay(); display.addEventListener('change', checkDisplay);
    const beforeInstall = (event: Event) => { event.preventDefault(); setInstallPrompt(event as InstallEvent); };
    const installed = () => { setStandalone(true); setInstallPrompt(null); };
    window.addEventListener('beforeinstallprompt', beforeInstall);
    window.addEventListener('appinstalled', installed);
    let disposed = false;
    let startupActivationTimer:ReturnType<typeof setTimeout>|undefined;
    let registration: ServiceWorkerRegistration | undefined;
    let previousController = navigator.serviceWorker?.controller ?? null;
    let lastCheck = 0;
    let checking=false;
    const checkUpdate = (force=false) => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || !registration || checking || (!force&&performance.now() - lastCheck < 60000)) return;
      lastCheck = performance.now();checking=true;
      void registration.update().catch(() => { if (!disposed) setUnavailable(true); }).finally(()=>{checking=false});
    };
    checkUpdateRef.current=checkUpdate;
    const checkOnResume=()=>checkUpdate();
    const checkTimer=setInterval(checkOnResume,60000);
    window.addEventListener('focus',checkOnResume);window.addEventListener('pageshow',checkOnResume);window.addEventListener('online',checkOnResume);
    const changed = () => {
      if(startupReload.current){clearTimeout(startupActivationTimer);startupReload.current=false;if(!reload()){setStartup('ready');setReloadAvailable(true)}return;}
      if (chosenActivation.current === navigator.serviceWorker.controller && chosenActivation.current) { activationCleanup.current?.(); chosenActivation.current = null; setActivating(false);setWaiting(null);if(!reload())setReloadAvailable(true);return; }
      if (previousController) { setWaiting(null); setReloadAvailable(true); }
      previousController = navigator.serviceWorker.controller;
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', changed);
      void navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then(async value => {
        if (disposed) return;
        registration = value;
        if (value.waiting) setWaiting(value.waiting);
        const inspect = () => {
          const worker = value.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (disposed) return;
            if (worker.state === 'installed' && navigator.serviceWorker.controller) setWaiting(value.waiting);
            if (worker.state === 'redundant') setUnavailable(true);
          });
        };
        value.addEventListener('updatefound', inspect); inspect();
        lastCheck = performance.now();
        try {
          const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),15000);
          let latest:{schemaVersion:number;version:string;entry:string};
          try{const response=await fetch('/build-version.json',{cache:'no-store',credentials:'omit',redirect:'error',signal:abort.signal});if(!response.ok)throw Error('version_unavailable');latest=await response.json();if(latest.schemaVersion!==1||!/^[a-f0-9]{24}$/.test(latest.version)||!/^\/assets\/[^/]+\.js$/.test(latest.entry))throw Error('invalid_version')}finally{clearTimeout(timer)}
          if(disposed)return;
          const current=Array.from(document.scripts).some(script=>new URL(script.src||location.href).pathname===latest.entry);
          const askVersion=(target:ServiceWorker)=>new Promise<string>((resolve,reject)=>{const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('version_timeout'))},5000);channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data?.version)};target.postMessage({type:'GET_BUILD_VERSION'},[channel.port2])});
          // R083: a running build whose active worker already holds the latest version needs no update round trip.
          // Any other answer (mismatch, timeout) takes the full path below.
          const fresh=current&&!value.waiting&&!value.installing&&!!value.active&&await askVersion(value.active).catch(()=>null)===latest.version;
          if(disposed)return;
          if(fresh){sessionStorage.removeItem('mw-startup-upgrade');setStartup('ready');return;}
          if(!current)setStartup('upgrading');
          let updateTimer:ReturnType<typeof setTimeout>|undefined;try{await Promise.race([value.update(),new Promise((_,reject)=>{updateTimer=setTimeout(()=>reject(Error('update_timeout')),20000)})]);}finally{clearTimeout(updateTimer)}
          if(disposed)return;
          const installing=value.installing;
          if(installing&& !['installed','activated'].includes(installing.state))await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>finish(false),20000);const changed=()=>{if(['installed','activated'].includes(installing.state))finish(true);else if(installing.state==='redundant')finish(false)};function finish(ok:boolean){clearTimeout(timer);installing!.removeEventListener('statechange',changed);ok?resolve():reject(Error('install_failed'))}installing.addEventListener('statechange',changed);changed()});
          if(disposed)return;
          const target=value.waiting??value.active??installing;if(!target)throw Error('worker_unavailable');
          const installedVersion=await askVersion(target);
          if(disposed)return;if(installedVersion!==latest.version)throw Error('deployment_changed');
          if(!current||value.waiting){
            if(sessionStorage.getItem('mw-startup-upgrade')===latest.version)throw Error('upgrade_reload_incomplete');
            sessionStorage.setItem('mw-startup-upgrade',latest.version);
            setStartup('upgrading');
            if(value.waiting){startupReload.current=true;value.waiting.postMessage({type:'ACTIVATE_UPDATE'});startupActivationTimer=setTimeout(()=>{if(!disposed&&startupReload.current){startupReload.current=false;setStartup('error')}},20000)}
            else {startupReload.current=true;if(!reload()){startupReload.current=false;setReloadAvailable(true);setStartup('ready')}}
          }else {sessionStorage.removeItem('mw-startup-upgrade');setStartup('ready');}
        } catch { clearTimeout(startupActivationTimer);if (!disposed){startupReload.current=false;setUnavailable(true);setStartup(navigator.onLine?'error':'offline')} }
      }).catch(() => { if (!disposed){startupReload.current=false;setUnavailable(true);setStartup(navigator.onLine?'error':'offline')} });
      document.addEventListener('visibilitychange', checkOnResume);
    } else {setUnavailable(true);setStartup('error');}
    return () => {
      disposed = true;clearTimeout(startupActivationTimer); startupReload.current=false; manifest.remove(); touch.remove();
      display.removeEventListener('change', checkDisplay);
      window.removeEventListener('beforeinstallprompt', beforeInstall); window.removeEventListener('appinstalled', installed);
      navigator.serviceWorker?.removeEventListener('controllerchange', changed);
      document.removeEventListener('visibilitychange', checkOnResume);clearInterval(checkTimer);checkUpdateRef.current=()=>{};window.removeEventListener('focus',checkOnResume);window.removeEventListener('pageshow',checkOnResume);window.removeEventListener('online',checkOnResume);
    };
  }, [attempt]);
  async function install() {
    if (!installPrompt) return;
    try { await installPrompt.prompt(); await installPrompt.userChoice; }
    catch { setUnavailable(true); }
    finally { setInstallPrompt(null); }
  }
  function update() {
    if(!canReload()||activating)return;
    requestedAt.current=performance.now();
    if (reloadAvailable) { reload(); return; }
    if (!waiting) return;
    activationCleanup.current?.();
    const target = waiting;
    chosenActivation.current = target; setActivating(true); setUnavailable(false);
    const failed = () => {
      activationCleanup.current?.(); chosenActivation.current = null;
      setActivating(false); setUnavailable(true);
      if (target.state === 'redundant') setWaiting(null);
    };
    const stateChanged = () => { if (target.state === 'redundant') failed(); };
    const timeout = window.setTimeout(failed, 15000);
    target.addEventListener('statechange', stateChanged);
    activationCleanup.current = () => {
      window.clearTimeout(timeout); target.removeEventListener('statechange', stateChanged);
      activationCleanup.current = null;
    };
    try {
      if (target.state === 'redundant') { failed(); return; }
      target.postMessage({ type: 'ACTIVATE_UPDATE' });
    } catch { failed(); }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-checks a pending update retry when the app resumes; resumeTick is the resume trigger
  useEffect(()=>{if(retryPending&&safe&&document.visibilityState==='visible'){setRetryPending(false);setAttempt(value=>value+1)}},[retryPending,safe,resumeTick]);
  // No automatic runtime update: a ready build is announced and applied only when the user chooses (startup still applies the latest build before the session).
  const updateReady=startup==='ready'&&!activating&&!reloading&&((reloadAvailable&&dismissed!=='reload')||(!!waiting&&!reloadAvailable&&dismissed!==waiting));
  const dismissUpdate=()=>setDismissed(reloadAvailable?'reload':waiting);
  return { safe,checkUpdate:()=>checkUpdateRef.current(true),startup,retryStartup:()=>{if(canReload())setAttempt(value=>value+1);else setRetryPending(true)},continueSavedOffline:()=>setStartup('offline'),canonical, standalone, canInstall: Boolean(installPrompt), install, waiting: Boolean(waiting), reloadAvailable, unavailable, activating, reloading, updateReady, dismissUpdate, update };
}