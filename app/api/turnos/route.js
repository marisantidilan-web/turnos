import {
  getSharedQueue,
  isInsideQueueRadius,
  isOutsideQueueRadius,
  normalizeLocation
} from '../../../lib/turn-queue.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, max-age=0' }
  });
}

function isValidId(id) {
  return typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function queueSnapshot() {
  return Array.from(getSharedQueue().values());
}

export async function GET() {
  return jsonResponse({ queue: queueSnapshot() });
}

export async function POST(request) {
  const payload = await readJson(request);
  if (!payload || !isValidId(payload.id)) return jsonResponse({ error: 'invalid-request' }, 400);

  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
    return jsonResponse({ error: 'invalid-name' }, 400);
  }

  const location = normalizeLocation(payload.location);
  if (!location) return jsonResponse({ error: 'invalid-location' }, 400);
  if (!isInsideQueueRadius(location)) return jsonResponse({ error: 'outside-geofence' }, 403);

  const queue = getSharedQueue();
  if (queue.has(payload.id)) {
    queue.set(payload.id, { ...queue.get(payload.id), name });
  } else {
    queue.set(payload.id, { id: payload.id, name, joinedAt: Date.now() });
  }

  return jsonResponse({ queue: queueSnapshot() }, 201);
}

export async function PUT(request) {
  const payload = await readJson(request);
  if (!payload || !isValidId(payload.id)) return jsonResponse({ error: 'invalid-request' }, 400);

  const queue = getSharedQueue();
  if (!queue.has(payload.id)) return jsonResponse({ error: 'turn-not-found' }, 404);

  const location = normalizeLocation(payload.location);
  if (!location) return jsonResponse({ error: 'invalid-location' }, 400);

  const removed = isOutsideQueueRadius(location);
  if (removed) queue.delete(payload.id);
  return jsonResponse({ queue: queueSnapshot(), removed });
}

export async function DELETE(request) {
  const payload = await readJson(request);
  if (!payload || !isValidId(payload.id)) return jsonResponse({ error: 'invalid-request' }, 400);

  getSharedQueue().delete(payload.id);
  return jsonResponse({ queue: queueSnapshot() });
}
