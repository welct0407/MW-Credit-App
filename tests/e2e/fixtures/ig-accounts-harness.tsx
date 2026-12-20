// R226 B11: the Instagram accounts group, the avatar and More's Accounts to Confirm, each on the real device repository
// (synthetic scope, same origin, so online-only commands are sent) with every API call answered by the spec.
import'../../../apps/pwa/src/tokens.css';import'../../../apps/pwa/src/style.css';import'../../../apps/pwa/src/live-style.css';import'../../../apps/pwa/src/glass.css';
import {useState,useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
import {refreshSnapshot,subscribeRefresh} from '../../../apps/pwa/src/context-refresh';
import {ownerOfflineRepository} from '../../../apps/pwa/src/owner-offline';
import {BorrowerRecord} from '../../../apps/pwa/src/BorrowerRecord';
import {BorrowerLead} from '../../../apps/pwa/src/ListLead';
import {IgAccountsToConfirm,IgConfirmRow,useIgPendingCount} from '../../../apps/pwa/src/IgAccountsToConfirm';
import {clearAvatarPhotos} from '../../../apps/pwa/src/avatar-photos';
import {HeaderActionButtons,useHeaderActions} from '../../../apps/pwa/src/HeaderAction';

const w=window as any;
function Confirm({access,thai}:{access:any;thai:boolean}){
 const [open,setOpen]=useState(false),count=useIgPendingCount(access,!open);
 return open?<><button type="button" onClick={()=>setOpen(false)}>Back to More</button><IgAccountsToConfirm access={access} thai={thai}/></>:<section className="more-view" aria-label="More"><IgConfirmRow count={count} thai={thai} onOpen={()=>setOpen(true)}/><p data-testid="count">{String(count)}</p></section>;
}
function App(){
 const [state,setState]=useState<{name:string;access:any;thai:boolean;rows?:any[];focusPending?:boolean}|null>(null),actions=useHeaderActions();
 // The header's refresh label (context-refresh.ts): the page that registered the refresh names it.
 const refresh=useSyncExternalStore(subscribeRefresh,refreshSnapshot);
 w.selectIgCase=(name:string,options:{thai?:boolean;owner?:boolean;offlineOnly?:boolean;rows?:any[];focusPending?:boolean}={})=>{void (async()=>{
  const repo=ownerOfflineRepository({issuer:'https://securetoken.google.com/clever-oasis-508610-n7',uid:'ig-accounts-'+crypto.randomUUID()},'synthetic');await repo.authorize();
  w.__igRepo=repo;setState({name,thai:!!options.thai,rows:options.rows,focusPending:!!options.focusPending,access:{origin:location.origin,ownerTesting:options.owner!==false,offline:repo,offlineOnly:!!options.offlineOnly,fixtureBorrowerId:'',token:async()=>'synthetic-only',authFailure:(code:number)=>{w.__authFailures=(w.__authFailures??0)+1;w.__authFailure=code}}});
 })()};
 w.clearIgAvatars=clearAvatarPhotos;
 if(!state)return null;
 const {name,access,thai}=state;
 return <div className="live-shell"><header className="ig-test-bar"><HeaderActionButtons actions={actions}/><span data-testid="refresh-label">{refresh?.label??''}</span></header><main>{name==='record'?<BorrowerRecord access={access} id="B-1" thai={thai} focusIgPending={state.focusPending} onBack={()=>{}} onSaved={()=>{}}/>
  :name==='rows'?<ul className="ig-test-rows">{(state.rows??[]).map(row=><li key={row.id} className="borrower-card list-row" data-row={row.id}><BorrowerLead access={access} id={row.id} version={row.avatarVersion} name={row.name}/><strong>{row.name}</strong></li>)}</ul>
  :name==='confirm'?<Confirm access={access} thai={thai}/>:null}</main></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
