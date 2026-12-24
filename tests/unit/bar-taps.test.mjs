import test from 'node:test';
import assert from 'node:assert/strict';

// R246 (owner: "the app doesn't capture all my taps"): the bottom tabs and the header Back act when the finger lifts. A small
// stand-in for the page: two tabs and a list row side by side, 100 px each, and a click that reaches the document as in a browser.
class Element extends EventTarget{
 constructor(name,x,{control=false,bar=control}={}){super();Object.assign(this,{name,x,control,bar,disabled:false,pressed:false,clicks:0,blurred:0})}
 setAttribute(name){assert.equal(name,'data-pressed');this.pressed=true}
 removeAttribute(){this.pressed=false}
 toggleAttribute(_name,on){this.pressed=on}
 closest(selector){return (selector==='.live-bottom-nav button,.topbar .has-back'?this.control:this.bar)?this:null}
 click(){this.clicks++;press('click',{target:this,isTrusted:false})}
 blur(){this.blurred++;doc.activeElement=body}
}
const body=new Element('body',-1000),tabA=new Element('A',0,{control:true}),tabB=new Element('B',100,{control:true}),refresh=new Element('refresh',200,{bar:true}),row=new Element('row',300),field=new Element('field',400),page=[tabA,tabB,refresh,row,field];
const listeners=new Map();
const doc={activeElement:body,addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type,fn)=>{if(listeners.get(type)===fn)listeners.delete(type)},elementFromPoint:x=>page.find(node=>x>=node.x&&x<node.x+100)??null};
let clock=1000;
Object.assign(globalThis,{Element,HTMLElement:Element,document:doc,performance:{now:()=>clock}});
/** Sends one event and says whether it was cancelled (default) and stopped before the page saw it. */
function press(type,fields){const event={cancelable:true,isTrusted:true,...fields,prevented:false,stopped:false,preventDefault(){this.prevented=true},stopImmediatePropagation(){this.stopped=true}};listeners.get(type)?.(event);return event}
const {installBarTaps,onBarControl}=await import('../../apps/pwa/src/bar-taps.ts');
const finger=(target,identifier=1,dx=0,dy=0)=>({identifier,target,clientX:target.x+50+dx,clientY:700+dy});
const down=(touch,all=[touch])=>{press('pointerdown',{});return press('touchstart',{touches:all,changedTouches:[touch]})};
const up=(touch,rest=[],cancelable=true)=>press('touchend',{touches:rest,changedTouches:[touch],cancelable});
function use(run){return()=>{for(const node of page)Object.assign(node,{clicks:0,blurred:0,disabled:false,pressed:false});doc.activeElement=body;const stop=installBarTaps();try{run()}finally{stop();assert.equal(listeners.size,0)}}}

test('a lifted finger presses its control once and cancels the browser\'s own click',use(()=>{
 down(finger(tabA));assert.equal(up(finger(tabA)).prevented,true);assert.equal(tabA.clicks,1);
 // A mouse, the keyboard or VoiceOver brings a click alone: it is left as it is.
 assert.equal(press('click',{target:tabA,detail:1,pointerType:'mouse'}).stopped,false);
}));
test('a small drift is a tap; a longer one, or a finger lifted over another control, is not',use(()=>{
 for(const [dx,dy] of [[12,0],[0,14]]){tabA.clicks=0;down(finger(tabA));up(finger(tabA,1,dx,dy));assert.equal(tabA.clicks,1)}
 tabA.clicks=0;down(finger(tabA));assert.equal(up(finger(tabA,1,0,30)).prevented,false);
 const edge={...finger(tabA),clientX:95};down(edge);assert.equal(up({...edge,clientX:105}).prevented,false);
 assert.deepEqual([tabA.clicks,tabB.clicks],[0,0]);
}));
test('a control is marked pressed from the first touch while lifting there would press it, and never after',use(()=>{
 const move=(...at)=>press('touchmove',{touches:[],changedTouches:[finger(...at)]});
 down(finger(tabA));assert.equal(tabA.pressed,true);up(finger(tabA));assert.equal(tabA.pressed,false);
 down(finger(tabA));move(tabA,1,0,10);assert.equal(tabA.pressed,true);move(tabA,1,0,30);assert.equal(tabA.pressed,false);move(tabA,1,0,5);assert.equal(tabA.pressed,true);
 move(tabA,1,60,0);assert.deepEqual([tabA.pressed,tabB.pressed],[false,false]);up(finger(tabA,1,60,0));assert.deepEqual([tabA.pressed,tabA.clicks],[false,1]);
 down(finger(tabA));press('touchcancel',{touches:[],changedTouches:[finger(tabA)]});assert.equal(tabA.pressed,false);
 // An end that was lost: the next finger clears the mark.
 down(finger(tabA));down(finger(tabB,2));assert.deepEqual([tabA.pressed,tabB.pressed],[false,true]);
}));
test('a cancelled touch, a disabled control and anything outside the bars do nothing',use(()=>{
 down(finger(tabA));press('touchcancel',{touches:[],changedTouches:[finger(tabA)]});up(finger(tabA));
 tabA.disabled=true;down(finger(tabA));assert.equal(up(finger(tabA)).prevented,false);
 tabA.disabled=false;down(finger(tabA));tabA.disabled=true;up(finger(tabA));
 for(const node of [refresh,row]){down(finger(node));assert.equal(up(finger(node)).prevented,false)}
 assert.deepEqual([tabA.clicks,refresh.clicks,row.clicks],[0,0,0]);
}));
test('two thumbs on two tabs press both, in the order they lift; two fingers on one control press it once',use(()=>{
 const one=finger(tabA,1),two=finger(tabB,2);down(one);down(two,[one,two]);up(one,[two]);assert.deepEqual([tabA.clicks,tabB.clicks],[1,0]);up(two);assert.deepEqual([tabA.clicks,tabB.clicks],[1,1]);
 const again=finger(tabA,2);down(one);down(again,[one,again]);up(one,[again]);up(again);assert.equal(tabA.clicks,2);
}));
const tap=(cancelable=true)=>{down(finger(tabA));up(finger(tabA),[],cancelable)};
const native=(target,extra={})=>press('click',{target,detail:1,pointerType:'touch',...extra});
test('the browser\'s leftover click is dropped on whatever the press put under it, once, within 700 ms',use(()=>{
 for(const cancelable of [false,true])for(const target of [tabB,row]){tap(cancelable);assert.deepEqual([native(target).stopped,native(target).stopped],[true,false])}
 // An older browser's click names no pointer type.
 tap(false);assert.equal(native(row,{pointerType:undefined}).stopped,true);
 tap(false);clock+=701;assert.equal(native(row).stopped,false);
}));
test('a genuine second tap, right after the first, is never dropped',use(()=>{
 tap(false);press('pointerdown',{});assert.equal(native(row).stopped,false);
 tap();tap();assert.equal(tabA.clicks,3);
 // A finger that was already down elsewhere when the tab was lifted: its own click is not the leftover.
 const other=finger(row,2);press('pointerdown',{});press('touchstart',{touches:[other],changedTouches:[other]});const one=finger(tabA,1);down(one,[other,one]);up(one,[other]);up(other);assert.equal(native(row).stopped,false);
}));
test('a keyboard, VoiceOver or mouse click right after a tap is never dropped',use(()=>{
 tap(false);assert.equal(native(row,{detail:0,pointerType:''}).stopped,false);// Enter or Space
 tap(false);assert.equal(native(row,{detail:1,pointerType:''}).stopped,false);// VoiceOver
 tap(false);assert.equal(native(row,{detail:0,pointerType:undefined}).stopped,false);// an older browser's
 tap(false);assert.equal(native(row,{pointerType:'mouse'}).stopped,false);
 tap(false);press('pointerdown',{});assert.equal(native(row,{pointerType:'mouse'}).stopped,false);
 // The leftover is still dropped after one of them.
 tap(false);native(row,{detail:0,pointerType:''});assert.equal(native(row).stopped,true);
}));
test('a touch the browser would not let go of (the page scrolls) still presses once: its late click is dropped, a new press is not',use(()=>{
 down(finger(tabA));up(finger(tabA),[],false);assert.equal(tabA.clicks,1);
 const late=press('click',{target:tabA});assert.deepEqual([late.prevented,late.stopped],[true,true]);assert.equal(press('click',{target:tabA}).stopped,false);
 down(finger(tabA));up(finger(tabA),[],false);press('pointerdown',{});assert.equal(press('click',{target:tabA}).stopped,false);
 down(finger(tabA));up(finger(tabA),[],false);clock+=701;assert.equal(press('click',{target:tabA}).stopped,false);
}));
test('the tap takes the focus from a field, so the phone\'s keyboard closes',use(()=>{
 doc.activeElement=field;down(finger(tabA));up(finger(tabA));assert.equal(field.blurred,1);assert.equal(tabA.clicks,1);
}));
test('a touch whose end was lost is forgotten at the next one',use(()=>{
 down(finger(tabA,1));down(finger(tabB,2));up(finger(tabA,1),[finger(tabB,2)]);assert.equal(tabA.clicks,0);
}));
test('no page gesture starts on the bars\' controls',()=>{
 for(const node of [tabA,refresh])assert.equal(onBarControl(node),true);for(const node of [row,null])assert.equal(onBarControl(node),false);
});
