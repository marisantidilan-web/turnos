import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL(
  '../supabase/migrations/202612040001_turn_queue_pause.sql',
  import.meta.url
);
const migration = await readFile(migrationUrl, 'utf8');

test('pausing retains the existing queue record and original join time', () => {
  assert.match(migration, /add column if not exists is_paused boolean not null default false/i);
  assert.match(
    migration,
    /'joinedAt', queue\.joined_at[\s\S]*?'paused', queue\.is_paused/i
  );
  assert.match(
    migration,
    /update public\.turn_queue\s+set is_paused = true\s+where group_id = p_group_id and user_id = v_user_id/i
  );
  assert.doesNotMatch(migration, /set joined_at\s*=/i);
  assert.match(migration, /order by queue\.joined_at, queue\.user_id/i);
});

test('resuming a paused turn validates location against the 20-meter radius', () => {
  assert.match(migration, /create or replace function public\.resume_turn/i);
  assert.match(migration, /if v_distance \+ p_accuracy > 20/i);
  assert.match(
    migration,
    /update public\.turn_queue\s+set is_paused = false\s+where group_id = p_group_id and user_id = v_user_id/i
  );
});

test('geofence updates do not remove a paused participant', () => {
  assert.match(migration, /if not v_paused then[\s\S]*?if v_distance - p_accuracy > 20 then/i);
  assert.match(
    migration,
    /select queue\.is_paused into v_paused[\s\S]*?where queue\.group_id = p_group_id and queue\.user_id = v_user_id\s+for update/i
  );
  assert.match(migration, /delete from public\.turn_queue[\s\S]*?v_removed := found/i);
});

test('only authenticated users can pause and resume their own turn', () => {
  assert.match(migration, /revoke all on function public\.pause_turn\(uuid\) from public, anon/i);
  assert.match(migration, /grant execute on function public\.pause_turn\(uuid\) to authenticated/i);
  assert.match(migration, /revoke all on function public\.resume_turn\([\s\S]*?from public, anon/i);
  assert.match(migration, /grant execute on function public\.resume_turn\([\s\S]*?to authenticated/i);
  assert.match(migration, /where group_id = p_group_id and user_id = v_user_id/i);
});
