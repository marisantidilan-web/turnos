import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationUrl = new URL(
  '../supabase/migrations/202612050001_location_and_group_passwords.sql',
  import.meta.url
);
const migration = await readFile(migrationUrl, 'utf8');

test('group keys are stored as bcrypt hashes outside the discoverable group table', () => {
  assert.match(migration, /create extension if not exists pgcrypto with schema extensions/i);
  assert.match(migration, /create table if not exists public\.turn_group_secrets/i);
  assert.match(migration, /extensions\.crypt\(p_password, extensions\.gen_salt\('bf', 10\)\)/i);
  assert.match(migration, /extensions\.crypt\(p_password, v_password_hash\) <> v_password_hash/i);
  assert.match(migration, /revoke all on table public\.turn_group_secrets from anon, authenticated/i);
  assert.match(migration, /'requires_password', exists/i);
  assert.match(migration, /'member_count', case[\s\S]*?else 0\s+end,\s+'requires_password'/i);
  assert.doesNotMatch(migration, /'password_hash'\s*,/i);
});

test('group queue access and realtime row visibility require group membership for protected groups', () => {
  assert.match(migration, /create table if not exists public\.turn_group_members/i);
  assert.match(migration, /insert into public\.turn_group_members[\s\S]*?from public\.turn_queue/i);
  assert.match(migration, /create or replace function public\.can_access_turn_group/i);
  assert.match(migration, /create policy "Group members can view grouped turn queue"[\s\S]*?using \(public\.can_access_turn_group\(group_id\)\)/i);
  assert.match(migration, /drop policy if exists "Group members can view grouped turn queue"/i);
  assert.match(migration, /if not public\.can_access_turn_group\(p_group_id\) then[\s\S]*?group-password-required/i);
});

test('new groups can have an optional key and wrong keys do not grant membership', () => {
  assert.match(migration, /p_password text default null/i);
  assert.match(migration, /octet_length\(p_password\) not between 6 and 72/i);
  assert.match(migration, /create or replace function public\.access_turn_group/i);
  assert.match(migration, /raise exception using message = 'group-password-required'/i);
  assert.match(migration, /insert into public\.turn_group_members \(group_id, user_id\)[\s\S]*?on conflict do nothing/i);
});

test('only the group administrator can add, change, or remove its key', () => {
  assert.match(migration, /create or replace function public\.set_turn_group_password/i);
  assert.match(migration, /where id = p_group_id and admin_user_id = v_user_id/i);
  assert.match(migration, /delete from public\.turn_group_secrets[\s\S]*?where group_id = p_group_id/i);
  assert.match(migration, /on conflict \(group_id\) do update[\s\S]*?set password_hash = excluded\.password_hash/i);
  assert.match(migration, /grant execute on function public\.set_turn_group_password\(uuid, text\) to authenticated/i);
});

test('joining and resuming use the best estimated position instead of rejecting by uncertainty radius', () => {
  assert.match(migration, /create or replace function public\.join_turn/i);
  assert.match(migration, /if v_distance > 20 then/i);
  assert.match(migration, /create or replace function public\.resume_turn/i);
  assert.match(migration, /if v_distance > 20 then/i);
  assert.doesNotMatch(migration, /v_distance \+ p_accuracy > 20/i);
});
