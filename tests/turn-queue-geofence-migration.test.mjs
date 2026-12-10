import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL(
  '../supabase/migrations/202612060001_turn_queue_geofence_distances.sql',
  import.meta.url
);
const migration = await readFile(migrationUrl, 'utf8');

test('joining and resuming accept the estimated position up to 50 meters', () => {
  const joinFunction = migration.match(/create or replace function public\.join_turn[\s\S]*?\n\$\$;/i)?.[0];
  const resumeFunction = migration.match(/create or replace function public\.resume_turn[\s\S]*?\n\$\$;/i)?.[0];

  assert.ok(joinFunction);
  assert.ok(resumeFunction);
  assert.match(joinFunction, /if v_distance > 50 then/i);
  assert.match(resumeFunction, /if v_distance > 50 then/i);
  assert.doesNotMatch(joinFunction, /v_distance\s*[+-]\s*p_accuracy/i);
  assert.doesNotMatch(resumeFunction, /v_distance\s*[+-]\s*p_accuracy/i);
});

test('geofence updates check active turns and preserve paused turns', () => {
  assert.match(migration, /if not v_paused then/i);
  assert.match(
    migration,
    /select queue\.is_paused into v_paused[\s\S]*?where queue\.group_id = p_group_id and queue\.user_id = v_user_id\s+for update/i
  );
});

test('geofence RPC access remains restricted to authenticated users', () => {
  assert.match(migration, /revoke all on function public\.update_turn_location\([\s\S]*?from public, anon/i);
  assert.match(migration, /grant execute on function public\.update_turn_location\([\s\S]*?to authenticated/i);
});
