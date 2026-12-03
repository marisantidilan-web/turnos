export const TURN_QUEUE_CENTER = Object.freeze({
  latitude: 10.3529113,
  longitude: -67.0415930
});

export const TURN_QUEUE_RADIUS_METERS = 20;

const EARTH_RADIUS_METERS = 6_371_000;
const sharedQueueKey = Symbol.for('turnos-app.shared-queue');

export function normalizeLocation(location) {
  const latitude = Number(location?.latitude);
  const longitude = Number(location?.longitude);
  const accuracy = Number(location?.accuracy);

  if (
    !Number.isFinite(latitude)
    || latitude < -90
    || latitude > 90
    || !Number.isFinite(longitude)
    || longitude < -180
    || longitude > 180
    || !Number.isFinite(accuracy)
    || accuracy < 0
    || accuracy > 10_000
  ) {
    return null;
  }

  return { latitude, longitude, accuracy };
}

export function distanceFromQueueCenter(location) {
  const validLocation = normalizeLocation(location);
  if (!validLocation) return Infinity;

  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(validLocation.latitude - TURN_QUEUE_CENTER.latitude);
  const longitudeDelta = radians(validLocation.longitude - TURN_QUEUE_CENTER.longitude);
  const centerLatitude = radians(TURN_QUEUE_CENTER.latitude);
  const latitude = radians(validLocation.latitude);
  const haversine = (
    Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(centerLatitude) * Math.cos(latitude) * Math.sin(longitudeDelta / 2) ** 2
  );

  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function isInsideQueueRadius(location) {
  const validLocation = normalizeLocation(location);
  return Boolean(
    validLocation
    && distanceFromQueueCenter(validLocation) + validLocation.accuracy <= TURN_QUEUE_RADIUS_METERS
  );
}

export function isOutsideQueueRadius(location) {
  const validLocation = normalizeLocation(location);
  return Boolean(
    validLocation
    && distanceFromQueueCenter(validLocation) - validLocation.accuracy > TURN_QUEUE_RADIUS_METERS
  );
}

export function getSharedQueue() {
  if (!globalThis[sharedQueueKey]) {
    globalThis[sharedQueueKey] = new Map();
  }

  return globalThis[sharedQueueKey];
}
