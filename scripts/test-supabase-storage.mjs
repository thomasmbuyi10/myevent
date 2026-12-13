import assert from 'node:assert/strict';
import test from 'node:test';
import { supabaseStorageApiHeaders } from '../server/storage/supabase-storage.headers.ts';

test('new Supabase secret API key works without a Bearer JWT header', () => {
  const headers = supabaseStorageApiHeaders('sb_secret_test_key');

  assert.equal(headers.apikey, 'sb_secret_test_key');
  assert.equal(headers.Authorization, undefined);
});

test('legacy service_role JWT remains supported', () => {
  const headers = supabaseStorageApiHeaders('legacy_service_role_jwt');

  assert.equal(headers.apikey, 'legacy_service_role_jwt');
  assert.equal(headers.Authorization, 'Bearer legacy_service_role_jwt');
});

test('JSON storage requests include the content type', () => {
  const headers = supabaseStorageApiHeaders('sb_secret_test_key', true);

  assert.equal(headers['Content-Type'], 'application/json');
});
