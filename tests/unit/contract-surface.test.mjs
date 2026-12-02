import test from 'node:test';import assert from 'node:assert/strict';
// APP-PAY-05: the unused in-process replay classifier is gone; SQL owns replay (pwa_submit_selected_charges_v1).
test('payment command contract exports only the canonical builders used by services',async()=>{
 const contract=await import('../../services/contracts/payment-command.mjs');
 assert.deepEqual(Object.keys(contract).sort(),['canonicalActor','canonicalAllocationPlan','canonicalCommand','canonicalMaterializePlan','canonicalPrincipalPlan','canonicalReceipt','commandIdentity','payForwardDayAllowed']);
 assert.equal('classifyReplay' in contract,false);
});
// R196: the shared HTTP boundary also ends JSON answers (gzip for a client that accepts it); nothing else is exported.
test('the HTTP boundary exports the request start, the JSON end and their two constants',async()=>{
 const boundary=await import('../../services/lib/http-boundary.mjs');
 assert.deepEqual(Object.keys(boundary).sort(),['COMPRESS_MIN_BYTES','PREFLIGHT_MAX_AGE_SECONDS','acceptsGzip','beginRequest','endJson']);
});
