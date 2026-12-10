export const TURN_QUEUE_CENTER = Object.freeze({
  latitude: 10.3529113,
  longitude: -67.0415930
});

export const TURN_QUEUE_RADIUS_METERS = 50;
export const TURN_QUEUE_EXIT_RADIUS_METERS = 30;

const EARTH_RADIUS_METERS = 6_371_000;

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

export function distanceFromQueueCenter(location, center = TURN_QUEUE_CENTER) {
  const validLocation = normalizeLocation(location);
  const validCenter = normalizeLocation({ ...center, accuracy: 0 });
  if (!validLocation || !validCenter) return Infinity;

  const radians = (degrees) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(validLocation.latitude - validCenter.latitude);
  const longitudeDelta = radians(validLocation.longitude - validCenter.longitude);
  const centerLatitude = radians(validCenter.latitude);
  const latitude = radians(validLocation.latitude);
  const haversine = (
    Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(centerLatitude) * Math.cos(latitude) * Math.sin(longitudeDelta / 2) ** 2
  );

  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function isInsideQueueRadius(location, center = TURN_QUEUE_CENTER) {
  const validLocation = normalizeLocation(location);
  return Boolean(
    validLocation
    && distanceFromQueueCenter(validLocation, center) <= TURN_QUEUE_RADIUS_METERS
  );
}

export function isOutsideQueueRadius(location, center = TURN_QUEUE_CENTER) {
  const validLocation = normalizeLocation(location);
  return Boolean(
    validLocation
    && distanceFromQueueCenter(validLocation, center) - validLocation.accuracy > TURN_QUEUE_EXIT_RADIUS_METERS
  );
}
