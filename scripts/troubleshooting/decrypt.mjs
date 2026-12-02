#!/usr/bin/env node
// R072: node scripts/troubleshooting/decrypt.mjs <file> --out <path> [--key-file <pem>] [--secret <name>] [--project <id>] [--force]
// The private key stays in memory (Secret Manager through gcloud, or --key-file); it is never written or printed.
// Exit: 0 written, 1 usage/read/decrypt failure, 2 key id mismatch, 3 output inside a Git checkout or through a symlink, 4 output exists without --force.
import {spawnSync} from 'node:child_process';
import {closeSync,constants,existsSync,fchmodSync,lstatSync,openSync,readFileSync,realpathSync,writeSync} from 'node:fs';
import {basename,dirname,join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decryptTroubleshooting,parseTroubleshootingFile,TroubleshootingError} from './envelope.mjs';
const fail=(message,code=1)=>{console.error(message);process.exit(code)};
const args=process.argv.slice(2),options={secret:'mw-credit-app-troubleshooting-private-key',project:'clever-oasis-508610-n7',force:false},positional=[];
for(let i=0;i<args.length;i++){const arg=args[i];if(arg==='--force')options.force=true;else if(['--out','--key-file','--secret','--project'].includes(arg)){if(!args[i+1])fail('Missing value for '+arg);options[arg.slice(2).replace('-file','File')]=args[++i]}else if(arg.startsWith('--'))fail('Unknown option '+arg);else positional.push(arg)}
if(positional.length!==1||!options.out)fail('Usage: node scripts/troubleshooting/decrypt.mjs <file> --out <path> [--key-file <pem>] [--secret <name>] [--project <id>] [--force]');
/** Decrypted borrower details must never land in a repository: refuse this checkout and any directory with a .git ancestor. */
const repository=realpathSync(resolve(dirname(fileURLToPath(import.meta.url)),'../..'));
// No symlink anywhere on the output path: the file lands exactly where it was named.
const lexists=path=>{try{return lstatSync(path)}catch{return null}};
for(let path=resolve(options.out);;path=dirname(path)){if(lexists(path)?.isSymbolicLink())fail('Refusing to write decrypted output through a symlink ('+path+')',3);if(dirname(path)===path)break}
let out;try{out=join(realpathSync(dirname(resolve(options.out))),basename(options.out))}catch{fail('The output directory does not exist')}
const inside=(child,parent)=>child===parent||child.startsWith(parent.endsWith(sep)?parent:parent+sep);
if(inside(out,repository))fail('Refusing to write decrypted output inside the repository',3);
for(let directory=dirname(out);;directory=dirname(directory)){if(existsSync(join(directory,'.git')))fail('Refusing to write decrypted output inside a Git checkout ('+directory+')',3);if(dirname(directory)===directory)break}
if(lexists(out)&&!options.force)fail('Output exists; pass --force to replace it',4);
let envelope;try{envelope=parseTroubleshootingFile(readFileSync(positional[0],'utf8'))}catch(error){fail(error instanceof TroubleshootingError?error.message:'Could not read the troubleshooting file')}
let privateKey;
if(options.keyFile)privateKey=readFileSync(options.keyFile,'utf8');
else{const result=spawnSync(process.env.GCLOUD_EXECUTABLE||'gcloud',['secrets','versions','access','latest','--secret',options.secret,'--project',options.project],{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:1<<20});
 if(result.status!==0||!result.stdout)fail('Could not read the private key from Secret Manager ('+options.secret+', exit '+(result.status??'none')+')');privateKey=result.stdout}
let payload;try{payload=decryptTroubleshooting(envelope,privateKey)}catch(error){fail(error instanceof TroubleshootingError?error.message:'The file could not be decrypted',error?.code==='key'?2:1)}finally{privateKey=undefined}
let descriptor;
try{descriptor=openSync(out,constants.O_WRONLY|constants.O_CREAT|constants.O_NOFOLLOW|(options.force?constants.O_TRUNC:constants.O_EXCL),0o600)}
catch(error){fail(error?.code==='EEXIST'?'Output exists; pass --force to replace it':error?.code==='ELOOP'?'Refusing to write decrypted output through a symlink':'Could not open the output file ('+(error?.code??'error')+')',error?.code==='EEXIST'?4:error?.code==='ELOOP'?3:1)}
try{fchmodSync(descriptor,0o600);writeSync(descriptor,JSON.stringify(payload,null,2)+'\n')}finally{closeSync(descriptor)}
const count=value=>Array.isArray(value)?value.length:0;
// R133: schema 2 adds each domain's last request and the startup marks; a schema 1 file prints 'unknown' for them.
const known=value=>value===undefined||value===null||value===''?'unknown':String(value);
const age=at=>{const time=Date.parse(at),created=Date.parse(payload.createdAt??envelope.createdAt);return Number.isFinite(time)&&Number.isFinite(created)?Math.max(0,Math.round((created-time)/60000))+' min ago':'unknown'};
// R195: schema 3 adds each domain's timings; a second line per domain only when they exist, so a schema 1 or 2 file prints as before.
const timings=value=>'wait '+known(value.waitMs)+' ms, body '+known(value.bodyMs)+' ms, need '+known(value.needMs)+' ms ('+known(value.needRounds)+' round(s), '+known(value.adopted)+' adopted), apply '+known(value.applyMs)+' ms, save '+known(value.saveMs)+' ms';
const timed=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const domains=(Array.isArray(payload.offline?.domains)?payload.offline.domains:[]).flatMap(row=>['  '+known(row?.domain)+': status '+known(row?.lastStatus)+', code '+known(row?.lastCode)+', last success '+age(row?.lastSuccessAt)+', last failure '+age(row?.lastFailureAt),
 ...(timed(row?.lastTimings)?['    last check: '+timings(row.lastTimings)+(timed(row.slowest)?'; slowest ('+known(row.slowest.kind)+', '+age(row.slowest.at)+'): '+timings(row.slowest):'')+'; interruptions '+known(row.interruptions)+(row.lastErrorName?'; last local error '+known(row.lastErrorName)+' at '+known(row.lastErrorStage):'')]:[])]);
// R197: schema 4 adds the heal-time differences; printed only when there are any, so a schema 1 to 3 file prints as before.
const heals=(Array.isArray(payload.offline?.reconcileDiffs)?payload.offline.reconcileDiffs:[]).map(entry=>'  '+known(entry?.domain)+' ('+age(entry?.at)+', last written by '+known(entry?.writtenBy)+'): '+((Array.isArray(entry?.keys)?entry.keys:[]).map(item=>known(item?.key)+' +'+known(item?.added)+' -'+known(item?.removed)+' ~'+known(item?.changed)+(Array.isArray(item?.fields)&&item.fields.length?' ['+item.fields.join(', ')+']':'')).join('; ')||'no key'));
const marks=payload.app?.startup?.current,startup=['startupCheckDone','provisionalShown','sessionConfirmedMs','workspaceFirstRender','firstSyncDone'].map(name=>name+' '+(typeof marks?.[name]==='number'?marks[name]+' ms':'unknown')).join(', ');
console.log(['Written '+out+' (0600)','Schema: '+known(payload.schemaVersion),'Environment: '+envelope.environment,'Release: '+(payload.app?.release??'unknown')+' ('+(payload.app?.commit??'unknown')+')','Created: '+envelope.createdAt,'Events: '+count(payload.events),'Failed saves: '+count(payload.pending?.failed)+', queued: '+count(payload.pending?.queued)+(payload.signedOutStorage?' (signed out: '+count(payload.signedOutStorage.owners)+' owner store(s))':''),...(domains.length?['Domains:',...domains]:['Domains: unknown']),...(heals.length?['Heal diffs:',...heals]:[]),'Startup: '+startup].join('\n'));
