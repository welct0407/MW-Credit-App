// V169: a partner's theme colour is a preference, not part of the partner (management) version. services/business/management.mjs
// and pwa_apply_management_v2 hash the same jsonb without theme_colour (scripts/database/Test-ThemeColour.sql proves on a real
// database that a colour leaves the version as at V168 and that partner.update with that version still applies).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readManagement} from '../../services/business/management.mjs';

const capture=async(kind,options)=>{const queries=[];const client={query:async sql=>{queries.push(sql);return {rows:options.id?[{id:options.id,label:'x'}]:[]}}};await readManagement(client,kind,options);return queries[0]};

test('the partner version leaves theme_colour out, in the record and the list read; accounts and holders hash the whole row',async()=>{
 for(const options of[{id:'P1'},{}]){
  const sql=await capture('partners',options);
  assert.match(sql,/encode\(sha256\(convert_to\(\(to_jsonb\(p\)-'theme_colour'\)::text,'UTF8'\)\),'hex'\) version/);
  assert.doesNotMatch(sql,/to_jsonb\(p\)\)::text/);
 }
 assert.match(await capture('cash-accounts',{}),/convert_to\(\(to_jsonb\(a\)\)::text,'UTF8'\)/);
 assert.match(await capture('cash-holders',{}),/convert_to\(\(to_jsonb\(h\)\)::text,'UTF8'\)/);
});

test('V169 patches pwa_apply_management_v2 to hash the same partner jsonb',()=>{
 const migration=readFileSync(new URL('../../database/migrations/V169__partner_theme_colour.sql',import.meta.url),'utf8');
 assert.ok(migration.includes(`ELSIF kind='partner' THEN SELECT to_jsonb(t)-'theme_colour' INTO snapshot FROM public."Partners" t`));
 const current=readFileSync(new URL('../../database/current/public-functions.sql',import.meta.url),'utf8');
 assert.ok(current.includes(`SELECT to_jsonb(t)-'theme_colour' INTO snapshot FROM public."Partners" t`),'regenerate public-functions.sql');
});
