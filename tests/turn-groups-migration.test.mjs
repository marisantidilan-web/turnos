import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL(
  '../supabase/migrations/202612030002_turn_groups.sql',
  import.meta.url
);
const migration = await readFile(migrationUrl, 'utf8');

test('the migration stores independent named groups and group-specific queues', () => {
  assert.match(migration, /create table if not exists public\.turn_groups/i);
  assert.match(migration, /primary key \(group_id, user_id\)/i);
  assert.match(migration, /unique index if not exists turn_groups_name_ci_unique/i);
  assert.match(migration, /on delete cascade/i);
});

test('the initial group migration stores the administrator location for geofence checks', () => {
  assert.match(migration, /center_latitude double precision/i);
  assert.match(migration, /center_longitude double precision/i);
  assert.match(migration, /v_distance \+ p_accuracy > 20/i);
  assert.match(migration, /v_distance - p_accuracy > 20/i);
});

test('only the creator can delete a group', () => {
  assert.match(
    migration,
    /where id = p_group_id and admin_user_id = v_user_id/i
  );
  assert.match(migration, /not-group-admin/i);
});

test('the migration secures direct table writes and enables realtime for groups and queues', () => {
  assert.match(migration, /alter table public\.turn_groups enable row level security/i);
  assert.match(migration, /alter table public\.turn_queue enable row level security/i);
  assert.match(migration, /revoke all on table public\.turn_groups from anon, authenticated/i);
  assert.match(migration, /revoke all on table public\.turn_queue from anon, authenticated/i);
  assert.equal((migration.match(/alter publication supabase_realtime add table/g) || []).length, 2);
});

test('the group migration preserves queue order', () => {
  assert.match(migration, /order by queue\.joined_at, queue\.user_id/);
});
