import assert from 'node:assert/strict';
import test from 'node:test';
import {
  distanceFromQueueCenter,
  getSharedQueue,
  isInsideQueueRadius,
  isOutsideQueueRadius,
  TURN_QUEUE_CENTER
} from '../lib/turn-queue.mjs';
import { DELETE, GET, POST, PUT } from '../app/api/turnos/route.js';

const makeRequest = (method, body) => new Request('http://localhost/api/turnos', {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

test('the configured coordinates are the center of the service area', () => {
  assert.equal(distanceFromQueueCenter({ ...TURN_QUEUE_CENTER, accuracy: 0 }), 0);
});

test('joining requires the reported GPS accuracy to fit inside the 20-meter radius', () => {
  assert.equal(isInsideQueueRadius({ ...TURN_QUEUE_CENTER, accuracy: 0 }), true);
  assert.equal(isInsideQueueRadius({
    latitude: TURN_QUEUE_CENTER.latitude,
    longitude: TURN_QUEUE_CENTER.longitude + 0.0001,
    accuracy: 10
  }), false);
});

test('the queue only removes a person when GPS confirms they are outside the radius', () => {
  assert.equal(isOutsideQueueRadius({
    latitude: TURN_QUEUE_CENTER.latitude,
    longitude: TURN_QUEUE_CENTER.longitude + 0.0004,
    accuracy: 2
  }), true);
  assert.equal(isOutsideQueueRadius({
    latitude: TURN_QUEUE_CENTER.latitude,
    longitude: TURN_QUEUE_CENTER.longitude + 0.0002,
    accuracy: 5
  }), false);
});

test('the API joins a nearby person and removes them after they leave the radius', async () => {
  const id = 'a'.repeat(32);
  const joinResponse = await POST(makeRequest('POST', {
    id,
    name: 'Ana',
    location: { ...TURN_QUEUE_CENTER, accuracy: 0 }
  }));
  assert.equal(joinResponse.status, 201);

  const queueResponse = await GET();
  assert.deepEqual((await queueResponse.json()).queue.map((person) => person.name), ['Ana']);

  const leaveResponse = await PUT(makeRequest('PUT', {
    id,
    location: {
      latitude: TURN_QUEUE_CENTER.latitude,
      longitude: TURN_QUEUE_CENTER.longitude + 0.0004,
      accuracy: 2
    }
  }));
  assert.equal(leaveResponse.status, 200);
  assert.equal((await leaveResponse.json()).removed, true);

  const deleteResponse = await DELETE(makeRequest('DELETE', { id }));
  assert.equal(deleteResponse.status, 200);
});

test('the API rejects a person outside the service area', async () => {
  const response = await POST(makeRequest('POST', {
    id: 'b'.repeat(32),
    name: 'Fuera',
    location: {
      latitude: TURN_QUEUE_CENTER.latitude,
      longitude: TURN_QUEUE_CENTER.longitude + 0.001,
      accuracy: 1
    }
  }));

  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'outside-geofence');
});

test('the in-memory queue is attached to the standalone server runtime', () => {
  const queue = getSharedQueue();
  const id = 'test-standalone';
  queue.set(id, { id, name: 'Memoria', joinedAt: Date.now() });
  assert.equal(getSharedQueue().get(id).name, 'Memoria');
  queue.delete(id);
});
