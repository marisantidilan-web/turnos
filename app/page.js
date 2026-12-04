'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseBrowserClient } from '../lib/supabase-browser';

const nameStorageKey = 'turnos-app-name';
const groupStorageKey = 'turnos-app-selected-group';
const refreshIntervalMs = 15_000;
const geolocationOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 };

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

function getErrorCode(error) {
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('supabase-config-missing')) return 'configuration';
  if (message.includes('outside-geofence')) return 'outside-geofence';
  if (message.includes('group-name-taken')) return 'group-name-taken';
  if (message.includes('invalid-group-name')) return 'invalid-group-name';
  if (message.includes('not-group-admin')) return 'not-group-admin';
  if (message.includes('anonymous') || message.includes('signup is disabled')) return 'anonymous-auth';
  if (message.includes('invalid-name')) return 'invalid-name';
  if (message.includes('invalid-location')) return 'invalid-location';
  if (message.includes('group-not-found')) return 'group-not-found';
  return 'connection';
}

function errorMessage(code) {
  const messages = {
    configuration: 'Falta configurar la URL y la clave pública de Supabase.',
    'outside-geofence': 'Estás fuera de los 20 metros del punto del grupo. Acércate para marcar.',
    'geolocation-unavailable': 'Este navegador no permite consultar la ubicación.',
    'location-permission': 'Permite el acceso a tu ubicación para continuar.',
    'location-unavailable': 'No pudimos obtener tu ubicación. Activa el GPS e inténtalo otra vez.',
    'anonymous-auth': 'Supabase no tiene habilitado el acceso anónimo. Actívalo en Authentication > Sign In / Providers.',
    'invalid-group-name': 'El nombre del grupo debe tener entre 2 y 50 caracteres.',
    'group-name-taken': 'Ya existe un grupo con ese nombre. Elige otro.',
    'invalid-name': 'Escribe un nombre de hasta 60 caracteres.',
    'invalid-location': 'No se pudo validar la ubicación. Activa el GPS e inténtalo otra vez.',
    'not-group-admin': 'Solo la persona que creó este grupo puede eliminarlo.',
    'group-not-found': 'Este grupo ya no existe. Actualiza la lista.',
    connection: 'No se pudo conectar con Supabase. Revisa la configuración y tu conexión.',
    'leave-failed': 'No se pudo quitar el turno. Inténtalo otra vez.'
  };
  return messages[code] || messages.connection;
}

function getRpcError(error) {
  const details = String(error?.details || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  const match = `${message} ${details}`.match(/(?:message|error):\s*([a-z0-9-]+)/);
  return getErrorCode({ message: match?.[1] || message });
}

export default function HomePage() {
  const [name, setName] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [participantId, setParticipantId] = useState('');
  const [supabase, setSupabase] = useState(null);
  const [groups, setGroups] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [queue, setQueue] = useState([]);
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const watchId = useRef(null);
  const selectedGroupId = selectedGroup?.id || null;

  const refreshGroups = useCallback(async () => {
    if (!supabase) return [];

    const { data, error: groupsError } = await supabase.rpc('list_turn_groups');
    if (groupsError) throw groupsError;
    if (!Array.isArray(data)) throw new Error('invalid-groups-response');

    setGroups(data);
    setGroupsLoaded(true);
    setSelectedGroup((current) => {
      if (!current) return null;
      const updated = data.find((group) => group.id === current.id);
      if (updated) {
        return current.name === updated.name
          && current.admin_id === updated.admin_id
          && current.member_count === updated.member_count
          && current.created_at === updated.created_at
          ? current
          : updated;
      }
      window.localStorage.removeItem(groupStorageKey);
      return null;
    });
    return data;
  }, [supabase]);

  const refreshQueue = useCallback(async () => {
    if (!supabase || !selectedGroupId) return;

    const { data, error: queueError } = await supabase.rpc('group_turn_queue_snapshot', {
      p_group_id: selectedGroupId
    });
    if (queueError) throw queueError;
    if (!Array.isArray(data)) throw new Error('invalid-queue-response');

    setQueue(data);
    setQueueLoaded(true);
    setConnectionError('');
    if (participantId) setJoined(data.some((person) => person.id === participantId));
  }, [participantId, selectedGroupId, supabase]);

  useEffect(() => {
    let active = true;

    const initialize = async () => {
      try {
        setName(window.localStorage.getItem(nameStorageKey) || '');

        const client = getSupabaseBrowserClient();
        const { data: sessionData, error: sessionError } = await client.auth.getSession();
        if (sessionError) throw sessionError;

        let user = sessionData.session?.user;
        if (!user) {
          const { data, error: signInError } = await client.auth.signInAnonymously();
          if (signInError) throw signInError;
          user = data.user;
        }

        if (!user) throw new Error('anonymous-authentication-failed');
        if (!active) return;

        setSupabase(client);
        setParticipantId(user.id);
        const savedGroupId = window.localStorage.getItem(groupStorageKey);
        setSelectedGroup(savedGroupId
          ? { id: savedGroupId, name: 'Cargando grupo…', admin_id: null }
          : null);
      } catch (initializationError) {
        if (!active) return;
        setGroupsLoaded(true);
        setQueueLoaded(true);
        setConnectionError(errorMessage(getErrorCode(initializationError)));
      }
    };

    initialize();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;
    let active = true;
    let loading = false;

    const loadGroups = async () => {
      if (loading) return;
      loading = true;
      try {
        await refreshGroups();
        if (active) setConnectionError('');
      } catch (groupsError) {
        if (active) setConnectionError(errorMessage(getRpcError(groupsError)));
      } finally {
        loading = false;
      }
    };

    loadGroups();
    const channel = supabase
      .channel('turn-groups-live')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'turn_groups'
      }, loadGroups)
      .subscribe((status) => {
        if (!active) return;
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnectionError('No se pudo iniciar la actualización en vivo. Reintentando…');
        } else if (status === 'SUBSCRIBED') {
          loadGroups();
        }
      });

    const intervalId = window.setInterval(loadGroups, refreshIntervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') loadGroups();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      supabase.removeChannel(channel);
    };
  }, [refreshGroups, supabase]);

  useEffect(() => {
    setQueue([]);
    setJoined(false);
    setQueueLoaded(!selectedGroup);
    if (!selectedGroupId || !supabase) return undefined;

    let active = true;
    let loading = false;
    const loadQueue = async () => {
      if (loading) return;
      loading = true;
      try {
        await refreshQueue();
      } catch (queueError) {
        if (active) setConnectionError(errorMessage(getRpcError(queueError)));
      } finally {
        loading = false;
      }
    };

    loadQueue();
    const channel = supabase
      .channel(`turn-queue-${selectedGroupId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'turn_queue',
        filter: `group_id=eq.${selectedGroupId}`
      }, loadQueue)
      .subscribe((status) => {
        if (!active) return;
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setConnectionError('No se pudo iniciar la actualización en vivo. Reintentando…');
        } else if (status === 'SUBSCRIBED') {
          loadQueue();
        }
      });

    const intervalId = window.setInterval(loadQueue, refreshIntervalMs);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') loadQueue();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      supabase.removeChannel(channel);
    };
  }, [refreshQueue, selectedGroupId, supabase]);

  useEffect(() => {
    if (!joined || !participantId || !selectedGroupId || !supabase || !navigator.geolocation) {
      return undefined;
    }
    let active = true;

    watchId.current = navigator.geolocation.watchPosition(async ({ coords }) => {
      setGpsActive(true);
      try {
        const { data, error: locationError } = await supabase.rpc('update_turn_location', {
          p_group_id: selectedGroupId,
          p_latitude: coords.latitude,
          p_longitude: coords.longitude,
          p_accuracy: coords.accuracy
        });

        if (!active) return;
        if (locationError) {
          setConnectionError(errorMessage(getRpcError(locationError)));
          return;
        }
        if (!Array.isArray(data?.queue)) {
          setConnectionError(errorMessage('connection'));
          return;
        }

        setQueue(data.queue);
        setConnectionError('');
        if (data.removed) {
          setJoined(false);
          setError('Saliste de los 20 metros de este grupo y se quitó tu turno.');
        }
      } catch {
        if (active) setConnectionError(errorMessage('connection'));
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
  }, [joined, participantId, selectedGroupId, supabase]);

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

  async function handleSelectGroup(group) {
    if (busy) return;
    if (joined && selectedGroup && !window.confirm(
      'Al cambiar de grupo saldrás de la fila actual. ¿Quieres continuar?'
    )) return;

    if (joined && selectedGroup && supabase) {
      setBusy(true);
      try {
        const { error: leaveError } = await supabase.rpc('leave_turn', {
          p_group_id: selectedGroup.id
        });
        if (leaveError) throw leaveError;
      } catch {
        setError(errorMessage('leave-failed'));
        setBusy(false);
        return;
      }
      setBusy(false);
    }

    selectGroup(group);
  }

  async function handleBackToGroups() {
    if (busy) return;
    if (joined && selectedGroup && !window.confirm(
      'Al cambiar de grupo saldrás de la fila actual. ¿Quieres continuar?'
    )) return;

    if (joined && selectedGroup && supabase) {
      setBusy(true);
      try {
        const { error: leaveError } = await supabase.rpc('leave_turn', {
          p_group_id: selectedGroup.id
        });
        if (leaveError) throw leaveError;
      } catch {
        setError(errorMessage('leave-failed'));
        setBusy(false);
        return;
      }
      setBusy(false);
    }

    window.localStorage.removeItem(groupStorageKey);
    setSelectedGroup(null);
    setQueue([]);
    setJoined(false);
    setError('');
  }

  function selectGroup(group) {
    setSelectedGroup(group);
    setQueue([]);
    setJoined(false);
    setQueueLoaded(false);
    setError('');
    try {
      window.localStorage.setItem(groupStorageKey, group.id);
    } catch {
      setConnectionError('No se pudo guardar el grupo en este teléfono.');
    }
  }

  async function handleCreateGroup(event) {
    event.preventDefault();
    if (busy || !supabase) return;

    const cleanName = groupName.trim();
    if (cleanName.length < 2 || cleanName.length > 50) {
      setError(errorMessage('invalid-group-name'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const location = await getCurrentPosition();
      const { data, error: createError } = await supabase.rpc('create_turn_group', {
        p_name: cleanName,
        p_latitude: location.latitude,
        p_longitude: location.longitude,
        p_accuracy: location.accuracy
      });
      if (createError) throw createError;
      if (!data?.id) throw new Error('invalid-group-response');

      setGroupName('');
      selectGroup(data);
      await refreshGroups();
      setError('');
    } catch (createError) {
      if (createError.message === 'geolocation-unavailable') {
        setError(errorMessage('geolocation-unavailable'));
      } else if (createError.code === 1) {
        setError(errorMessage('location-permission'));
      } else if (createError.code === 2 || createError.code === 3) {
        setError(errorMessage('location-unavailable'));
      } else {
        setError(errorMessage(getRpcError(createError)));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(event) {
    event.preventDefault();
    if (busy || !supabase || !participantId || !selectedGroup) return;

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
      const { data, error: joinError } = await supabase.rpc('join_turn', {
        p_group_id: selectedGroup.id,
        p_name: cleanName,
        p_latitude: location.latitude,
        p_longitude: location.longitude,
        p_accuracy: location.accuracy
      });
      if (joinError) throw joinError;
      if (!Array.isArray(data)) throw new Error('invalid-queue-response');

      setQueue(data);
      setJoined(true);
      setConnectionError('');
    } catch (joinError) {
      if (joinError.code === 1) {
        setError(errorMessage('location-permission'));
      } else if (joinError.code === 2 || joinError.code === 3) {
        setError(errorMessage('location-unavailable'));
      } else {
        setError(errorMessage(getRpcError(joinError)));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleLeave() {
    if (busy || !supabase || !selectedGroup) return;
    setBusy(true);
    setError('');
    try {
      const { data, error: leaveError } = await supabase.rpc('leave_turn', {
        p_group_id: selectedGroup.id
      });
      if (leaveError) throw leaveError;
      if (!Array.isArray(data)) throw new Error('invalid-queue-response');

      setQueue(data);
      setJoined(false);
    } catch {
      setError(errorMessage('leave-failed'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGroup() {
    if (busy || !supabase || !selectedGroup) return;
    if (!window.confirm(`¿Eliminar el grupo "${selectedGroup.name}" y todos sus turnos?`)) return;

    setBusy(true);
    setError('');
    try {
      const { error: deleteError } = await supabase.rpc('delete_turn_group', {
        p_group_id: selectedGroup.id
      });
      if (deleteError) throw deleteError;

      window.localStorage.removeItem(groupStorageKey);
      setSelectedGroup(null);
      setQueue([]);
      setJoined(false);
      await refreshGroups();
    } catch (deleteError) {
      setError(errorMessage(getRpcError(deleteError)));
    } finally {
      setBusy(false);
    }
  }

  const filteredGroups = groups.filter((group) => (
    group.name.toLocaleLowerCase().includes(groupSearch.trim().toLocaleLowerCase())
  ));
  const isGroupAdmin = Boolean(selectedGroup && selectedGroup.admin_id === participantId);
  const firstInLine = queue[0];
  const position = queue.findIndex((person) => person.id === participantId) + 1;

  return (
    <main className="page-shell">
      <section className="queue-card" aria-labelledby="page-title">
        <header className="page-header">
          <div className="brand-icon" aria-hidden="true">T</div>
          <p className="eyebrow">Fila en vivo</p>
          <h1 id="page-title">Turnos por grupo</h1>
          <p className="subtitle">Busca un grupo o crea uno para organizar los turnos.</p>
        </header>

        {!selectedGroup ? (
          <>
            <section className="group-section" aria-labelledby="create-group-title">
              <h2 id="create-group-title">Crear un grupo</h2>
              <p className="group-description">
                El GPS de este teléfono fijará el centro del grupo. Solo tú podrás eliminarlo.
              </p>
              <form className="join-form" onSubmit={handleCreateGroup}>
                <label htmlFor="group-name">Nombre del grupo</label>
                <input
                  id="group-name"
                  type="text"
                  value={groupName}
                  onChange={(event) => {
                    setGroupName(event.target.value);
                    setError('');
                  }}
                  maxLength={50}
                  autoComplete="off"
                  placeholder="Ej.: Motorizados de la plaza"
                  required
                />
                <button className="button" type="submit" disabled={busy || !participantId}>
                  {busy ? 'Guardando ubicación…' : 'Crear grupo en mi ubicación'}
                </button>
              </form>
            </section>

            <section className="people-section group-discovery" aria-labelledby="groups-title">
              <div className="section-title">
                <h2 id="groups-title">Buscar un grupo</h2>
                <span className="count">{groups.length}</span>
              </div>
              <input
                className="group-search"
                type="search"
                value={groupSearch}
                onChange={(event) => setGroupSearch(event.target.value)}
                placeholder="Escribe el nombre del grupo"
                aria-label="Buscar grupos por nombre"
              />
              {filteredGroups.length ? (
                <ul className="group-list">
                  {filteredGroups.map((group) => (
                    <li className="group-option" key={group.id}>
                      <div className="group-option-copy">
                        <strong>{group.name}</strong>
                        <span>{group.member_count} {group.member_count === 1 ? 'persona en fila' : 'personas en fila'}</span>
                      </div>
                      <button className="button group-select-button" type="button" onClick={() => handleSelectGroup(group)} disabled={busy}>
                        Entrar
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-state">
                  {groupsLoaded
                    ? groupSearch ? 'No hay grupos que coincidan con ese nombre.' : 'Todavía no hay grupos. Crea el primero.'
                    : 'Cargando grupos…'}
                </p>
              )}
            </section>
          </>
        ) : (
          <>
            <section className="selected-group-card">
              <div>
                <span className="first-label">GRUPO SELECCIONADO</span>
                <h2>{selectedGroup.name}</h2>
                <p>Centro fijado por su administrador · radio de 20 m</p>
              </div>
              {isGroupAdmin && <span className="admin-badge">Administrador</span>}
            </section>

            <button
              className="text-button"
              type="button"
              onClick={handleBackToGroups}
              disabled={busy}
            >
              ← Buscar otro grupo
            </button>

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
                  <span>Tu posición en {selectedGroup.name}</span>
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
                  Para entrar, debes estar dentro de 20 metros del centro que eligió el administrador.
                  Tu nombre se guarda en este teléfono.
                </p>
              </form>
            )}

            <section className="people-section" aria-labelledby="people-title">
              <div className="section-title">
                <h2 id="people-title">Personas en {selectedGroup.name}</h2>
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

            {isGroupAdmin && (
              <section className="admin-tools">
                <p>Este grupo y su ubicación solo los puedes administrar tú.</p>
                <button className="button danger-button" type="button" onClick={handleDeleteGroup} disabled={busy}>
                  {busy ? 'Eliminando…' : 'Eliminar grupo y sus turnos'}
                </button>
              </section>
            )}
          </>
        )}

        {error && <p className="message error-message" role="alert">{error}</p>}
        {connectionError && <p className="message connection-message" role="status">{connectionError}</p>}

        <footer className="page-footer">
          <span className="live-dot" aria-hidden="true" />
          <span>Grupos y filas sincronizados en vivo</span>
          {selectedGroup && <p>Al alejarte más de 20 m, se quitará tu turno.</p>}
        </footer>
      </section>
    </main>
  );
}
