'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const nameStorageKey = 'turnos-app-name';
const participantStorageKey = 'turnos-app-participant';
const refreshIntervalMs = 2500;
const geolocationOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 };

function getOrCreateParticipantId() {
  let id = window.localStorage.getItem(participantStorageKey);
  if (id) return id;

  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  window.localStorage.setItem(participantStorageKey, id);
  return id;
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('geolocation-unavailable'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy
      }),
      reject,
      geolocationOptions
    );
  });
}

function errorMessage(code) {
  const messages = {
    'outside-geofence': 'Estás fuera de los 20 metros del punto. Acércate para marcar.',
    'geolocation-unavailable': 'Este navegador no permite consultar la ubicación.',
    'location-permission': 'Permite el acceso a tu ubicación para marcar turno.',
    'location-unavailable': 'No pudimos obtener tu ubicación. Activa el GPS e inténtalo otra vez.',
    'invalid-name': 'Escribe un nombre de hasta 60 caracteres.',
    'connection': 'No se pudo conectar con la fila. Revisa tu conexión e inténtalo otra vez.',
    'leave-failed': 'No se pudo quitar el turno. Inténtalo otra vez.'
  };
  return messages[code] || 'No se pudo completar la operación. Inténtalo otra vez.';
}

async function sendJson(method, body) {
  const response = await fetch('/api/turnos', {
    method,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'connection');
  return result;
}

export default function HomePage() {
  const [name, setName] = useState('');
  const [participantId, setParticipantId] = useState('');
  const [queue, setQueue] = useState([]);
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const watchId = useRef(null);

  const refreshQueue = useCallback(async () => {
    const result = await sendJson('GET');
    setQueue(result.queue);
    setQueueLoaded(true);
    setConnectionError('');

    if (participantId) {
      setJoined(result.queue.some((person) => person.id === participantId));
    }
  }, [participantId]);

  useEffect(() => {
    try {
      setName(window.localStorage.getItem(nameStorageKey) || '');
      setParticipantId(getOrCreateParticipantId());
    } catch {
      setError('Activa el almacenamiento de este navegador para recordar tu turno.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    let loading = false;

    const loadQueue = async () => {
      if (loading) return;
      loading = true;
      try {
        await refreshQueue();
      } catch {
        if (active) setConnectionError('No se pudo cargar la fila. Reintentando…');
      } finally {
        loading = false;
      }
    };

    loadQueue();
    const intervalId = window.setInterval(loadQueue, refreshIntervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') loadQueue();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refreshQueue]);

  useEffect(() => {
    if (!joined || !participantId || !navigator.geolocation) return undefined;
    let active = true;

    watchId.current = navigator.geolocation.watchPosition(async ({ coords }) => {
      setGpsActive(true);
      try {
        const result = await sendJson('PUT', {
          id: participantId,
          location: {
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: coords.accuracy
          }
        });
        if (!active) return;

        setQueue(result.queue);
        if (result.removed) {
          setJoined(false);
          setError('Saliste de los 20 metros y se quitó tu turno.');
        }
      } catch {
        if (active) setConnectionError('No se pudo comprobar el GPS. Mantén esta página abierta.');
      }
    }, () => {
      if (active) setGpsActive(false);
    }, geolocationOptions);

    return () => {
      active = false;
      if (watchId.current !== null) {
        navigator.geolocation.clearWatch(watchId.current);
        watchId.current = null;
      }
    };
  }, [joined, participantId]);

  function handleNameChange(event) {
    const nextName = event.target.value;
    setName(nextName);
    setError('');
    try {
      window.localStorage.setItem(nameStorageKey, nextName);
    } catch {
      setError('No se pudo recordar el nombre en este teléfono.');
    }
  }

  async function handleJoin(event) {
    event.preventDefault();
    if (busy) return;

    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 60) {
      setError(errorMessage('invalid-name'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      window.localStorage.setItem(nameStorageKey, cleanName);
      const location = await getCurrentPosition();
      const result = await sendJson('POST', { id: participantId, name: cleanName, location });
      setQueue(result.queue);
      setJoined(true);
    } catch (requestError) {
      if (requestError.message === 'outside-geofence') {
        setError(errorMessage(requestError.message));
      } else if (requestError.message === 'geolocation-unavailable') {
        setError(errorMessage(requestError.message));
      } else if (requestError.code === 1) {
        setError(errorMessage('location-permission'));
      } else if (requestError.code === 2 || requestError.code === 3) {
        setError(errorMessage('location-unavailable'));
      } else {
        setError(errorMessage('connection'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleLeave() {
    if (busy || !participantId) return;
    setBusy(true);
    setError('');
    try {
      const result = await sendJson('DELETE', { id: participantId });
      setQueue(result.queue);
      setJoined(false);
    } catch {
      setError(errorMessage('leave-failed'));
    } finally {
      setBusy(false);
    }
  }

  const firstInLine = queue[0];
  const position = queue.findIndex((person) => person.id === participantId) + 1;

  return (
    <main className="page-shell">
      <section className="queue-card" aria-labelledby="page-title">
        <header className="page-header">
          <div className="brand-icon" aria-hidden="true">T</div>
          <p className="eyebrow">Fila en vivo</p>
          <h1 id="page-title">Turnos</h1>
          <p className="subtitle">Organiza tu espera, un turno a la vez.</p>
        </header>

        <section className="first-card" aria-live="polite">
          <span className="first-label">SIGUIENTE EN SER ATENDIDO</span>
          <strong>{firstInLine?.name || 'La fila está vacía'}</strong>
          <span>
            {firstInLine
              ? firstInLine.id === participantId ? '¡Te toca a ti!' : 'Es la primera persona de la fila.'
              : 'Marca tu turno para comenzar.'}
          </span>
        </section>

        {joined ? (
          <section className="my-turn">
            <div className="position-badge">
              <span>Tu posición</span>
              <strong>#{position || '—'}</strong>
            </div>
            <p>
              {gpsActive
                ? 'GPS activo: mantén esta página abierta mientras esperas.'
                : 'Activa el GPS y mantén esta página abierta mientras esperas.'}
            </p>
            <button className="button button-secondary" type="button" onClick={handleLeave} disabled={busy}>
              {busy ? 'Saliendo…' : 'Salir de la fila'}
            </button>
          </section>
        ) : (
          <form className="join-form" onSubmit={handleJoin}>
            <label htmlFor="participant-name">Tu nombre</label>
            <input
              id="participant-name"
              type="text"
              value={name}
              onChange={handleNameChange}
              maxLength={60}
              autoComplete="name"
              placeholder="Escribe tu nombre"
              required
            />
            <button className="button" type="submit" disabled={busy || !participantId}>
              {busy ? 'Comprobando ubicación…' : 'Marcar mi turno'}
            </button>
            <p className="hint">
              Para marcar, debes estar dentro de 20 metros del punto de atención.
              Tu nombre se guarda en este teléfono.
            </p>
          </form>
        )}

        <section className="people-section" aria-labelledby="people-title">
          <div className="section-title">
            <h2 id="people-title">Personas en la fila</h2>
            <span className="count">{queue.length}</span>
          </div>
          {queue.length > 0 ? (
            <ol className="queue-list">
              {queue.map((person, index) => (
                <li className={person.id === participantId ? 'queue-person current-person' : 'queue-person'} key={person.id}>
                  <span className="queue-number">{index + 1}</span>
                  <span className="person-name">
                    {person.name}{person.id === participantId ? ' (tú)' : ''}
                  </span>
                  {index === 0 && <span className="up-next">Ahora</span>}
                </li>
              ))}
            </ol>
          ) : (
            <p className="empty-state">
              {queueLoaded ? 'Aún no hay personas. Puedes ser el primero.' : 'Conectando con la fila…'}
            </p>
          )}
        </section>

        {error && <p className="message error-message" role="alert">{error}</p>}
        {connectionError && <p className="message connection-message" role="status">{connectionError}</p>}

        <footer className="page-footer">
          <span className="live-dot" aria-hidden="true" />
          <span>La fila se actualiza automáticamente</span>
          <p>Si te alejas más de 20 metros, tu turno se quitará.</p>
        </footer>
      </section>
    </main>
  );
}
