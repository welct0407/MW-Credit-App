import type React from 'react';
import {useEffect,useRef,useState} from 'react';
import type {usePwa} from './usePwa';
import {applicationEnvironment} from './environment';
import {releaseNumber} from './release';
import {readRunningBuildVersion} from './build-version';
import {releaseLabel,environmentLabel,copyText} from './about-details';
import {useContextRefresh} from './context-refresh';
import {chatDevice} from './ig-group-url';
import {prepareTroubleshootingFile,troubleshootingAvailable,type TroubleshootingContext} from './troubleshooting-collect';
import {THEME_PRESETS,contrastRatio,deriveTheme,normalizeThemeColour} from './theme-colour';
import {TEXT_SIZES,applyTextSize,readTextSize,writeTextSize,type TextSize} from './text-size';
/** One status line; the newest outcome (file or copy) replaces the previous one. */
type Notice='copied'|'copy-failed'|'shared'|'downloaded'|'file-failed'|null;
/** Web Share with files where the device offers it (asked once with an empty file of the same type); otherwise a download. */
/** V169 Appearance: the signed-in partner's theme colour (null is the environment colour), saved as a preference. Given
 * only with command access, which the preference save requires. */
export type AppearanceControl={value:string|null;choose:(value:string|null)=>void;disabled:boolean;message:string;messageError?:boolean};
const canShareFiles=()=>{try{return typeof navigator.share==='function'&&!!navigator.canShare?.({files:[new File([''],'mw-credit-troubleshooting.txt',{type:'text/plain'})]})}catch{return false}};
/** R072 About: release, build and device facts for support, available signed in or out; nothing that writes. The troubleshooting file is encrypted for the owner only. */
export function About({pwa,thai,email,signedIn,logo,hasCommandAccess,pendingVisible,online,onReviewSaved,troubleshooting,appearance}:{pwa:ReturnType<typeof usePwa>;thai:boolean;email:string|null;signedIn:boolean;logo:string;hasCommandAccess:boolean;pendingVisible:number;online:boolean;onReviewSaved?:()=>void;troubleshooting:()=>TroubleshootingContext;appearance?:AppearanceControl}){
 const t=(en:string,th:string)=>thai?th:en;
 const [build,setBuild]=useState<string|null|undefined>(undefined),[notice,setNotice]=useState<Notice>(null),fallback=useRef<HTMLTextAreaElement|null>(null),generation=useRef(0);
 const readBuild=()=>{const current=++generation.current;setBuild(undefined);void readRunningBuildVersion().then(value=>{if(current===generation.current)setBuild(value)})};
 // Prebuilt on open, refresh and after each use: iOS drops the tap's user activation if the click awaits storage or worker reads.
 // R156 (owner, 14 November 2026: "in web browser, send troubleshooting file triggers share screen while i just want to
 // save it through the browser"): a computer (chatDevice, the R154 phone/computer rule) always saves the file through the
 // browser's download; a phone keeps the share sheet with the download as its fallback.
 const [computer]=useState(()=>chatDevice()==='computer');
 const available=troubleshootingAvailable(),[share]=useState(()=>!computer&&canShareFiles()),context=useRef(troubleshooting);context.current=troubleshooting;
 const [prepared,setPrepared]=useState<{file:File;failedSaves:number}|null>(null),[fileFailed,setFileFailed]=useState(false),fileGeneration=useRef(0);
 const prepare=()=>{if(!available)return;const current=++fileGeneration.current;setFileFailed(false);void prepareTroubleshootingFile(context.current()).then(value=>{if(current===fileGeneration.current){setPrepared(value);setNotice(prior=>prior==='file-failed'?null:prior)}},()=>{if(current===fileGeneration.current){setPrepared(null);setFileFailed(true);setNotice('file-failed')}})};
 // biome-ignore lint/correctness/useExhaustiveDependencies: read once on open; Refresh reads again.
 useEffect(()=>{readBuild();prepare();return()=>{generation.current++;fileGeneration.current++}},[]);
 useContextRefresh(true,t('Refresh About','รีเฟรชหน้าเกี่ยวกับ'),()=>{readBuild();prepare()});
 const standalone=pwa.standalone||matchMedia('(display-mode: standalone)').matches,dev=applicationEnvironment!=='prod',updateAvailable=pwa.waiting||pwa.reloadAvailable;
 const text=copyText({release:releaseNumber,environment:applicationEnvironment,build:build??null,commit:__SOURCE_COMMIT__,standalone,online,pending:signedIn?pendingVisible:0});
 useEffect(()=>{if(notice==='copy-failed')fallback.current?.select()},[notice]);
 const download=(file:File)=>{const url=URL.createObjectURL(file),link=document.createElement('a');link.href=url;link.download=file.name;link.hidden=true;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('downloaded');prepare()};
 const send=()=>{const file=prepared?.file;if(!file)return;
  if(!share||!navigator.canShare?.({files:[file]})){download(file);return}
  navigator.share({files:[file]}).then(()=>{setNotice('shared');prepare()},(error:unknown)=>{if((error as {name?:string}|null)?.name==='AbortError')setNotice(null);else download(file)});
 };
 const row=(label:string,value:React.ReactNode)=><div><dt>{label}</dt><dd>{value}</dd></div>;
 const failedSaves=prepared?.failedSaves??0,status=notice==='file-failed'?t('Could not create the file. Try again or use Copy Details.','สร้างไฟล์ไม่สำเร็จ ลองอีกครั้งหรือใช้คัดลอกรายละเอียด'):notice==='copied'?t('Copied','คัดลอกแล้ว'):notice==='copy-failed'?t('Could not copy. Select the text below.','คัดลอกไม่สำเร็จ กรุณาเลือกข้อความด้านล่างเพื่อคัดลอก'):notice==='shared'?t('Shared.','แชร์แล้ว'):notice==='downloaded'?(computer?t('Saved. Send the file to the owner by LINE or email.','บันทึกแล้ว ส่งไฟล์ให้เจ้าของทาง LINE หรืออีเมล'):t('Downloaded. Send the file to the owner by LINE or email.','ดาวน์โหลดแล้ว ส่งไฟล์ให้เจ้าของทาง LINE หรืออีเมล')):'';
 return <section className="borrower-record about-record" aria-label={t('About','เกี่ยวกับ')}><h2>{t('About','เกี่ยวกับ')}</h2>
  <div className="about-identity"><img src={logo} alt=""/><strong>{t('MW Credit','MW สินเชื่อ')}</strong>{dev&&<span className="about-environment-tag">DEV</span>}</div>
  <section><h3>{t('Version','เวอร์ชัน')}</h3><dl>
   {row(t('Release','รีลีส'),releaseLabel(releaseNumber,applicationEnvironment,thai))}
   {row(t('Build','บิลด์'),build===undefined?t('Checking…','กำลังตรวจสอบ…'):build===null?t('Unavailable','ไม่พร้อมใช้งาน'):<code>{build}</code>)}
   {row(t('Source commit','คอมมิต'),<code>{__SOURCE_COMMIT__}</code>)}
   {row(t('Update','การอัปเดต'),<>{updateAvailable?t('A new version is ready.','มีเวอร์ชันใหม่พร้อมใช้'):t('Up to date','เป็นเวอร์ชันล่าสุด')}{updateAvailable&&<button type="button" className="secondary-button" disabled={pwa.startup!=='ready'||pwa.activating||!pwa.safe} onClick={pwa.update}>{pwa.reloadAvailable?t('Reload App','โหลดแอปใหม่'):t('Update and Reload','อัปเดตและโหลดใหม่')}</button>}</>)}
  </dl></section>
  <section><h3>{t('Environment and Account','สภาพแวดล้อมและบัญชี')}</h3><dl>
   {row(t('Environment','สภาพแวดล้อม'),environmentLabel(applicationEnvironment,thai))}
   {!signedIn?row(t('Account','บัญชี'),t('Not signed in','ยังไม่ได้ลงชื่อเข้าใช้')):email&&row(t('Signed in as','ลงชื่อเข้าใช้เป็น'),email)}
   {signedIn&&row(t('Access','สิทธิ์'),hasCommandAccess?t('Can record payments','บันทึกรับชำระได้'):t('Read-only','อ่านอย่างเดียว'))}
  </dl></section>
  {/* R225: Appearance is shown signed in or out: Text Size is per device; the theme colour needs a signed-in partner. */}
  <section className="about-appearance"><h3>{t('Appearance','รูปลักษณ์')}</h3>
   {signedIn&&appearance&&<ThemeColourPicker thai={thai} appearance={appearance}/>}
   <TextSizePicker thai={thai}/>
  </section>
  <section><h3>{t('This Device','อุปกรณ์นี้')}</h3><dl>
   {row(t('App mode','รูปแบบแอป'),standalone?t('Installed app','แอปที่ติดตั้งแล้ว'):t('Browser tab','แท็บเบราว์เซอร์'))}
   {row(t('Connection','การเชื่อมต่อ'),online?t('Online','ออนไลน์'):t('Offline','ออฟไลน์'))}
   {signedIn&&row(t('Waiting to sync','รอซิงค์'),<>{pendingVisible>0?(thai?pendingVisible+' รายการ':pendingVisible+' saved '+(pendingVisible===1?'change':'changes')):t('None','ไม่มี')}{pendingVisible>0&&onReviewSaved&&<button type="button" className="secondary-button" onClick={onReviewSaved}>{t('Review Saved Changes','ตรวจรายการที่บันทึก')}</button>}</>)}
   {row(t('Language','ภาษา'),thai?'ไทย':'English')}
  </dl></section>
  <section className="about-troubleshooting"><h3>{t('Troubleshooting','การแก้ปัญหา')}</h3>
   <p id="about-troubleshooting-help">{t('Creates an encrypted file for the app owner. Only the owner can open it. It may include details of saves that did not go through. Send it only to the owner.','สร้างไฟล์ที่เข้ารหัสสำหรับเจ้าของแอป เฉพาะเจ้าของเท่านั้นที่เปิดได้ อาจมีรายละเอียดของรายการที่บันทึกไม่สำเร็จ ส่งให้เจ้าของเท่านั้น')}</p>
   <div className="about-copy">
    <button type="button" disabled={!prepared} aria-busy={available&&!prepared&&!fileFailed} aria-describedby="about-troubleshooting-help" onClick={send}>{computer?t('Save Troubleshooting File','บันทึกไฟล์ข้อมูลแก้ปัญหา'):share?t('Send Troubleshooting File','ส่งไฟล์ข้อมูลแก้ปัญหา'):t('Download Troubleshooting File','ดาวน์โหลดไฟล์ข้อมูลแก้ปัญหา')}</button>
    {!available&&<span className="about-unavailable">{t('Unavailable on this device','ใช้ไม่ได้บนอุปกรณ์นี้')}</span>}
    <button type="button" className="secondary-button" onClick={async()=>{try{await navigator.clipboard.writeText(text);setNotice('copied')}catch{setNotice('copy-failed')}}}>{t('Copy Details','คัดลอกรายละเอียด')}</button>
    <span role="status">{status}</span>{fileFailed&&<button type="button" className="secondary-button" onClick={()=>{setNotice(null);prepare()}}>{t('Retry','ลองอีกครั้ง')}</button>}
    {notice==='copy-failed'&&<textarea ref={fallback} readOnly rows={10} value={text} aria-label={t('Details to copy','รายละเอียดสำหรับคัดลอก')}/>}
   </div>
   {failedSaves>0&&<p className="about-troubleshooting-ready">{thai?'ไฟล์พร้อมแล้ว · มีรายการที่บันทึกไม่สำเร็จ '+failedSaves+' รายการ':'File ready · includes '+failedSaves+' failed '+(failedSaves===1?'save':'saves')}</p>}
  </section>
 </section>;
}

/** V169: "Environment colour", the eight presets and a custom #rrggbb, as one radio group. The selection shows as a check mark
 * and bold text, not colour alone; every option is a 44px target. A choice applies at once and saves through the preference
 * (the caller reverts to the server value when the save is blocked or fails); the group is disabled while a preference waits. */
function ThemeColourPicker({thai,appearance}:{thai:boolean;appearance:AppearanceControl}){
 const t=(en:string,th:string)=>thai?th:en;
 const {value,choose,disabled,message,messageError=false}=appearance,preset=THEME_PRESETS.some(p=>p.hex===value),saved=value!==null&&!preset;
 const [customOpen,setCustomOpen]=useState(false),[text,setText]=useState(saved?value:''),[invalid,setInvalid]=useState(false),field=useRef<HTMLInputElement|null>(null);
 // biome-ignore lint/correctness/useExhaustiveDependencies: a saved custom colour (also one restored after a refused save) refills the field
 useEffect(()=>{if(saved){setText(value);setInvalid(false)}},[value]);
 const pick=(next:string|null)=>{setCustomOpen(false);setInvalid(false);if(next!==value)choose(next)};
 const apply=()=>{const next=normalizeThemeColour(text);if(next===null){setInvalid(true);field.current?.focus();return}setText(next);setInvalid(false);setCustomOpen(false);if(next!==value)choose(next)};
 const option=(key:string,hex:string|null,label:string,selected:boolean)=><label key={key} className={'theme-option'+(selected?' selected':'')}>
  <input type="radio" name="about-theme-colour" checked={selected} onChange={()=>pick(hex)}/>
  <span className={'theme-swatch'+(hex===null?' theme-swatch-environment':'')} style={hex?{background:hex}:undefined} aria-hidden="true"/>
  <span className="theme-option-label">{label}</span>{selected&&<span className="theme-check" aria-hidden="true">✓</span>}
 </label>;
 const customSelected=customOpen||saved;
 return <>
  <fieldset className="theme-options" disabled={disabled}>
   <legend>{t('Theme Colour','สีธีม')}</legend>
   {/* R225 B5: the save status sits under the heading, so it shows without scrolling (UX-R225-B5-10). A failed or refused
      save is an alert in the error colour (THEME-UX-19); an earlier outcome is not shown while Custom is being chosen
      (THEME-UX-20), so "Colour saved." does not read as the custom colour's result. */}
   {message&&!(customOpen&&!messageError)&&<p key={messageError?'alert':'status'} className={'theme-status'+(messageError?' is-error':'')} role={messageError?'alert':'status'}>{message}</p>}
   {option('environment',null,t('Environment colour','สีตามสภาพแวดล้อม'),value===null&&!customOpen)}
   {THEME_PRESETS.map(p=>option(p.id,p.hex,thai?p.th:p.en,value===p.hex&&!customOpen))}
   <label className={'theme-option'+(customSelected?' selected':'')}>
    <input type="radio" name="about-theme-colour" checked={customSelected} onChange={()=>{setCustomOpen(true);setInvalid(false);requestAnimationFrame(()=>field.current?.focus())}}/>
    <span className="theme-swatch" style={saved?{background:value}:undefined} aria-hidden="true"/>
    <span className="theme-option-label">{t('Custom','กำหนดเอง')}</span>{customSelected&&<span className="theme-check" aria-hidden="true">✓</span>}
   </label>
   {customSelected&&<form className="theme-custom" noValidate onSubmit={event=>{event.preventDefault();apply()}}>
    <label htmlFor="about-theme-custom">{t('Custom colour (#rrggbb)','สีที่กำหนดเอง (#rrggbb)')}</label>
    <div className="theme-custom-row">
     <input id="about-theme-custom" ref={field} type="text" inputMode="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={9} placeholder="#5b3cc4" value={text} aria-invalid={invalid||undefined} aria-describedby={invalid?'about-theme-custom-hint about-theme-custom-error':'about-theme-custom-hint'} onChange={event=>{setText(event.target.value);setInvalid(false)}}/>
     <p id="about-theme-custom-hint" className="theme-custom-hint">{t('Light colours can look like warnings.','สีอ่อนอาจดูคล้ายสีเตือน')}</p>
     {invalid&&<p id="about-theme-custom-error" className="theme-custom-error">{t('Enter six hex digits, for example #5b3cc4.','กรอกเลขฐานสิบหก 6 หลัก เช่น #5b3cc4')}</p>}
     <button type="submit" className="secondary-button">{t('Use Colour','ใช้สีนี้')}</button>
    </div>
   </form>}
  </fieldset>
  {/* R225 B3 (UX-APPLE-NAV-01): the colour no longer fills the bars. */}
  <p className="theme-custom-hint theme-bars-hint">{t('Bars stay neutral. The colour marks the selected tab, buttons, links and icons.','แถบด้านบนและด้านล่างคงเป็นสีกลาง สีที่เลือกใช้กับแท็บที่เลือก ปุ่ม ลิงก์ และไอคอน')}</p>
  <TintPreview thai={thai} colour={value??(applicationEnvironment==='prod'?'#d81b60':'#e8710a')}/>
 </>;
}

/** R225 B2 (UX-APPLE-COLOR-05; THEME-UX-18 to 21 for the preview): the tint the app uses for text and icons with the applied
 * colour (the environment colour when none is saved), in light and in dark, with its contrast on the harder surface of each
 * appearance. A colour too light or too dark for text is adjusted, never refused; the note says so. Fills keep the colour. */
function TintPreview({thai,colour}:{thai:boolean;colour:string}){
 const t=(en:string,th:string)=>thai?th:en,v=deriveTheme(colour),light=v['--tint-l'],dark=v['--tint-d'];
 const ratio=(a:string,b:string)=>new Intl.NumberFormat(thai?'th-TH':'en-GB',{minimumFractionDigits:1,maximumFractionDigits:1}).format(Math.floor(contrastRatio(a,b)*10)/10);
 return <div className="theme-tint-preview">
  <p className="theme-tint-title">{t('Text and icons','ตัวอักษรและไอคอน')}</p>
  <div className="theme-tint-samples" aria-hidden="true">
   <span className="theme-tint-sample" style={{color:light,background:'#f2f2f7'}}>Aa</span>
   <span className="theme-tint-sample" style={{color:dark,background:'#2c2c2e'}}>Aa</span>
  </div>
  <p className="theme-custom-hint">{t(`Contrast ${ratio(light,'#f2f2f7')}:1 in light, ${ratio(dark,'#2c2c2e')}:1 in dark.`,`ความต่างของสี ${ratio(light,'#f2f2f7')}:1 ในโหมดสว่าง ${ratio(dark,'#2c2c2e')}:1 ในโหมดมืด`)}
   {(light!==colour||dark!==colour)&&' '+t('Adjusted from the chosen colour so text stays readable.','ปรับจากสีที่เลือกเพื่อให้อ่านตัวอักษรได้ชัด')}</p>
 </div>;
}

/** R225 (UX-APPLE-A11Y-01): Text Size for this device, one radio group drawn as a segmented control (44px targets). A choice applies at once and is remembered on this device only; nothing is sent. */
function TextSizePicker({thai}:{thai:boolean}){
 const t=(en:string,th:string)=>thai?th:en;
 const [size,setSize]=useState<TextSize>(()=>readTextSize());
 const choose=(next:TextSize)=>{setSize(next);applyTextSize(next);writeTextSize(next)};
 return <fieldset className="theme-options text-size-options">
  <legend>{t('Text Size','ขนาดตัวอักษร')}</legend>
  {/* UX-R225-B1-07: the choices are one segmented control (the radios stay, visually hidden, so the group, names and keys
   are unchanged). */}
  <div className="segmented-control">{TEXT_SIZES.map(option=><label key={option.id} className={'segmented-option'+(size===option.id?' selected':'')}>
   <input type="radio" name="about-text-size" checked={size===option.id} onChange={()=>choose(option.id)}/>
   <span>{thai?option.th:option.en}</span>
  </label>)}</div>
  {/* UX-R225-B1-05: shown only where the root follows the iPhone text size (live-style.css, the tokens.css condition). */}
  <p className="theme-custom-hint text-size-system-hint">{t('Text also follows the text size set on the iPhone.','ขนาดตัวอักษรเป็นไปตามการตั้งค่าบน iPhone ด้วย')}</p>
 </fieldset>;
}
