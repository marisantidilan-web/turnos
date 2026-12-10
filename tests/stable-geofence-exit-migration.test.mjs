import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL(
  '../supabase/migrations/202612070001_stable_geofence_exit.sql',
  import.meta.url
);
const migration = await readFile(migrationUrl, 'utf8');

test('active turns require three reliable readings outside 30 meters for at least 15 seconds', () => {
  assert.match(migration, /v_distance - p_accuracy > 30/i);
  assert.match(migration, /v_outside_count >= 3/i);
  assert.match(migration, /v_observed_at - v_outside_since >= interval '15 seconds'/i);
  assert.match(migration, /v_observed_at - v_outside_last_at > interval '20 seconds'/i);
});

test('inside readings and paused turns clear pending exit observations', () => {
  assert.equal((migration.match(/outside_geofence_count = 0/g) || []).length, 2);
  assert.equal((migration.match(/outside_geofence_since = null/g) || []).length, 2);
  assert.equal((migration.match(/outside_geofence_last_at = null/g) || []).length, 2);
  assert.match(migration, /if v_paused then[\s\S]*?outside_geofence_count = 0/i);
});

test('turns are removed only after the stable-exit threshold is confirmed', () => {
  assert.match(
    migration,
    /if v_outside_count >= 3\s+and v_observed_at - v_outside_since >= interval '15 seconds' then\s+delete from public\.turn_queue/i
  );
  assert.match(migration, /revoke all on function public\.update_turn_location\([\s\S]*?from public, anon/i);
  assert.match(migration, /grant execute on function public\.update_turn_location\([\s\S]*?to authenticated/i);
});
