import {validBorrowerId} from '../business/borrowers.mjs';
const BASE='language,statementAccountId,statementDate',THEME=/^#[0-9a-f]{6}$/;
/** The operation wrapper must additionally bind targetId to the current mapped Partner.
 * V169: themeColour is optional (null, the environment colour, or a lowercase #rrggbb) and is emitted last only when
 * present, so a command without it keeps its canonical text and the stored colour (pwa_submit_operation_v2 order). */
export function canonicalPreferenceFields(input){
 if(!input||Array.isArray(input))throw Error('invalid_request');
 const theme=Object.hasOwn(input,'themeColour'),keys=Object.keys(input).filter(key=>key!=='themeColour').sort().join(',');
 if(keys!==BASE||!['English','ไทย'].includes(input.language)||(input.statementAccountId!==null&&!validBorrowerId(input.statementAccountId)))throw Error('invalid_request');
 if(theme&&input.themeColour!==null&&(typeof input.themeColour!=='string'||!THEME.test(input.themeColour)))throw Error('invalid_request');
 const value=input.statementDate;if(value!==null&&(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'0001-01-01'||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value))throw Error('invalid_request');
 return {language:input.language,statementAccountId:input.statementAccountId,statementDate:value,...(theme?{themeColour:input.themeColour}:{})};
}
