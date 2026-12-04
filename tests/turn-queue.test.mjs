import assert from 'node:assert/strict';
import test from 'node:test';
import {
  distanceFromQueueCenter,
  isInsideQueueRadius,
  isOutsideQueueRadius,
  normalizeLocation,
  TURN_QUEUE_CENTER,
  TURN_QUEUE_RADIUS_METERS
} from '../lib/turn-queue.mjs';

test('the configured coordinates are the center of the service area', () => {
  assert.equal(distanceFromQueueCenter({ ...TURN_QUEUE_CENTER, accuracy: 0 }), 0);
});

test('joining checks the best measured position without shrinking the radius by GPS uncertainty', () => {
  assert.equal(TURN_QUEUE_RADIUS_METERS, 20);
  assert.equal(isInsideQueueRadius({ ...TURN_QUEUE_CENTER, accuracy: 0 }), true);
  assert.equal(isInsideQueueRadius({
    latitude: TURN_QUEUE_CENTER.latitude,
    longitude: TURN_QUEUE_CENTER.longitude + 0.0001,
    accuracy: 10
  }), true);
  assert.equal(isInsideQueueRadius({
    latitude: TURN_QUEUE_CENTER.latitude,
    longitude: TURN_QUEUE_CENTER.longitude + 0.0003,
    accuracy: 50
  }), false);
});

test('leaving is confirmed only when GPS accuracy places the person outside the radius', () => {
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

test('each group can use its own administrator-selected location as the geofence center', () => {
  const center = { latitude: 10.5, longitude: -67.2 };
  assert.equal(distanceFromQueueCenter({ ...center, accuracy: 0 }, center), 0);
  assert.equal(isInsideQueueRadius({ ...center, accuracy: 1 }, center), true);
  assert.equal(isInsideQueueRadius({
    latitude: center.latitude,
    longitude: center.longitude + 0.0004,
    accuracy: 1
  }, center), false);
  assert.equal(isInsideQueueRadius({
    latitude: center.latitude,
    longitude: center.longitude + 0.0001,
    accuracy: 25
  }, center), true);
});

test('invalid coordinates and accuracy readings are rejected', () => {
  assert.equal(normalizeLocation({ latitude: 91, longitude: 0, accuracy: 1 }), null);
  assert.equal(normalizeLocation({ latitude: 10, longitude: 0, accuracy: -1 }), null);
  assert.equal(normalizeLocation({ latitude: 10, longitude: 0, accuracy: Infinity }), null);
  assert.equal(isInsideQueueRadius({ latitude: NaN, longitude: 0, accuracy: 0 }), false);
});
