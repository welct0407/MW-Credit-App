// R225 B4 (Chase): a Receive Payment sheet closed with Done while its payment waited on this device still announces the
// post when that payment syncs (the borrower's "Payment received" banner), as the page did. Each announcement is armed
// with the offline repository (one owner in one environment) that queued the payment, and is dropped when that payment
// reaches an outcome or when that repository is left: sign-out, an owner change or an environment change
// (live-main.tsx drops them as the repository changes). So it can only announce to the owner that queued the payment.
// It only listens: the payment, its queue, its sync and its reconciliation are untouched.
type Announcement={repository:object;requestId:string;listener:(event:Event)=>void};
const armed=new Set<Announcement>();
function drop(entry:Announcement){armed.delete(entry);window.removeEventListener('mw-offline-sync-outcome',entry.listener)}
/** Announce once when the queued request reports posted; drop on any final outcome. */
export function announceWhenPosted(repository:object,requestId:string,announce:(requestId:string)=>void){
 const entry:Announcement={repository,requestId,listener:event=>{
  const detail=(event as CustomEvent).detail;if(detail?.requestId!==requestId||!armed.has(entry))return;
  const data=detail.data,posted=data?.kind==='recorded'&&data.originalOutcome?.status==='posted';
  if(detail.kind==='blocked'||data?.kind==='recorded'||data?.kind==='conflict')drop(entry);
  if(posted)announce(requestId);
 }};
 armed.add(entry);window.addEventListener('mw-offline-sync-outcome',entry.listener);
}
/** Drop every announcement armed with this repository (sign-out, owner change, environment change). */
export function dropPostedAnnouncements(repository:object){for(const entry of [...armed])if(entry.repository===repository)drop(entry)}
