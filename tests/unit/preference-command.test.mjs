import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalPreferenceFields} from '../../services/contracts/preference-command.mjs';
test('own preference payload excludes actor, delivery and financial fields',()=>{const input={language:'ไทย',statementAccountId:'synthetic-account',statementDate:'2026-10-09'};assert.deepEqual(canonicalPreferenceFields(input),input);for(const extra of ['partnerId','loginEmail','email','reviewer','amount'])assert.throws(()=>canonicalPreferenceFields({...input,[extra]:'x'}));});
test('preference clearing is explicit and dates/languages closed',()=>{assert.deepEqual(canonicalPreferenceFields({language:'English',statementAccountId:null,statementDate:null}),{language:'English',statementAccountId:null,statementDate:null});for(const value of ['2026-02-30','2026-13-01','not-date'])assert.throws(()=>canonicalPreferenceFields({language:'English',statementAccountId:null,statementDate:value}));assert.throws(()=>canonicalPreferenceFields({language:'other',statementAccountId:null,statementDate:null}));});
// V169: themeColour is optional, null (the environment colour) or a lowercase #rrggbb, and emitted last only when present.
test('theme colour: omitted stays absent, null and lowercase hex pass, anything else is refused',()=>{
 const base={language:'English',statementAccountId:null,statementDate:null};
 const omitted=canonicalPreferenceFields(base);assert.equal(Object.hasOwn(omitted,'themeColour'),false);assert.deepEqual(Object.keys(omitted),['language','statementAccountId','statementDate']);
 assert.deepEqual(canonicalPreferenceFields({...base,themeColour:null}),{...base,themeColour:null});
 const valid=canonicalPreferenceFields({themeColour:'#5b3cc4',...base});assert.deepEqual(valid,{...base,themeColour:'#5b3cc4'});assert.deepEqual(Object.keys(valid),['language','statementAccountId','statementDate','themeColour'],'the SQL canonical order: themeColour last');
 for(const themeColour of['#5B3CC4','#FFD54F','5b3cc4','#5b3cc','#5b3cc44','#gggggg','#5b3cc4 ',' #5b3cc4','',0,true,{},['#5b3cc4']])assert.throws(()=>canonicalPreferenceFields({...base,themeColour}),/invalid_request/,String(themeColour));
 assert.throws(()=>canonicalPreferenceFields({...base,themeColour:'#5b3cc4',theme:'#5b3cc4'}));assert.throws(()=>canonicalPreferenceFields({themeColour:'#5b3cc4'}));
});
