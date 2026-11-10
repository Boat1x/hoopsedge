import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapLegacyRow} from '../../../scripts/ufc/import-onlyfights.mjs';
const user='00000000-0000-0000-0000-000000000001';
test('legacy identity mapping is explicit and leaves original payloads alone',()=>{
 const raw={owner_id:'old-user',payload:'{"email":"not-an-identity-proof"}',id:'share'};
 assert.deepEqual(mapLegacyRow('app_shares',raw,{'old-user':user}),{...raw,owner_id:'supabase:'+user});
 assert.equal(raw.owner_id,'old-user');
 assert.throws(()=>mapLegacyRow('app_shares',raw,{}));
 assert.throws(()=>mapLegacyRow('app_shares',raw,{'old-user':'matching-email@example.com'}));
 assert.throws(()=>mapLegacyRow('auth.users',raw,{'old-user':user}));
});
