'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseBrowserClient } from '../lib/supabase-browser';

const nameStorageKey = 'turnos-app-name';
const groupStorageKey = 'turnos-app-selected-group';
const groupPasswordsStorageKey = 'turnos-app-group-passwords';
const refreshIntervalMs = 15_000;
const geolocationOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 12_000 };
const locationSamplingTimeoutMs = 8_000;
const preferredLocationAccuracyMeters = 20;

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('geolocation-unavailable'));
      return;
    }

    let bestLocation = null;
    let watchId = null;
    let timeoutId = null;
    let finished = false;

    const finish = (error, location) => {
      if (finished) return;
      finished = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (error) reject(error);
      else resolve(location);
    };

    timeoutId = window.setTimeout(() => {
      if (bestLocation) finish(null, bestLocation);
      else finish({ code: 2 });
    }, locationSamplingTimeoutMs);

    watchId = navigator.geolocation.watchPosition(({ coords }) => {
      const location = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy: coords.accuracy
      };
      if (
        !Number.isFinite(location.latitude)
        || !Number.isFinite(location.longitude)
        || !Number.isFinite(location.accuracy)
        || location.accuracy < 0
      ) return;

      if (!bestLocation || location.accuracy < bestLocation.accuracy) {
        bestLocation = location;
      }
      if (location.accuracy <= preferredLocationAccuracyMeters) {
        finish(null, location);
      }
    }, (error) => {
      if (bestLocation) finish(null, bestLocation);
      else finish(error);
    }, geolocationOptions);
    if (finished && watchId !== null) navigator.geolocation.clearWatch(watchId);
  });
}

function readRememberedGroupPasswords() {
  const saved = window.localStorage.getItem(groupPasswordsStorageKey);
  if (!saved) return {};
  const passwords = JSON.parse(saved);
  return passwords && typeof passwords === 'object' && !Array.isArray(passwords)
    ? passwords
    : {};
}

function rememberGroupPassword(groupId, password, remember) {
  const passwords = readRememberedGroupPasswords();
  if (remember && password) passwords[groupId] = password;
  else delete passwords[groupId];
  window.localStorage.setItem(groupPasswordsStorageKey, JSON.stringify(passwords));
}

function getErrorCode(error) {
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('supabase-config-missing')) return 'configuration';
  if (message.includes('outside-geofence')) return 'outside-geofence';
  if (message.includes('group-password-required')) return 'group-password-required';
  if (message.includes('invalid-group-password')) return 'invalid-group-password';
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
    'outside-geofence': 'La ubicación estimada está fuera de los 50 metros del grupo. Activa la ubicación precisa y vuelve a intentarlo.',
    'geolocation-unavailable': 'Este navegador no permite consultar la ubicación.',
    'location-permission': 'Permite el acceso a tu ubicación para continuar.',
    'location-unavailable': 'No pudimos obtener tu ubicación. Activa la ubicación precisa del teléfono y del navegador e inténtalo al aire libre.',
    'anonymous-auth': 'Supabase no tiene habilitado el acceso anónimo. Actívalo en Authentication > Sign In / Providers.',
    'invalid-group-name': 'El nombre del grupo debe tener entre 2 y 50 caracteres.',
    'group-name-taken': 'Ya existe un grupo con ese nombre. Elige otro.',
    'group-password-required': 'Escribe la clave correcta para entrar a este grupo.',
    'invalid-group-password': 'La clave del grupo debe tener entre 6 y 72 bytes.',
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
  return getErrorCode({ message: match?.[1] || `${message} ${details}` });
}

export default function HomePage() {
  const [name, setName] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupPassword, setGroupPassword] = useState('');
  const [accessPassword, setAccessPassword] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [participantId, setParticipantId] = useState('');
  const [supabase, setSupabase] = useState(null);
  const [groups, setGroups] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [pendingGroup, setPendingGroup] = useState(null);
  const [queue, setQueue] = useState([]);
  const [joined, setJoined] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const [gpsAccuracy, setGpsAccuracy] = useState(null);
  const [nativeBackgroundSupported, setNativeBackgroundSupported] = useState(false);
  const [rememberGroupPasswordEnabled, setRememberGroupPasswordEnabled] = useState(true);
  const [rememberAccessPasswordEnabled, setRememberAccessPasswordEnabled] = useState(true);
  const [rememberAdminPasswordEnabled, setRememberAdminPasswordEnabled] = useState(true);
  const watchId = useRef(null);
  const restoredGroupRef = useRef(false);
  const selectedGroupId = selectedGroup?.id || null;

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;

    let active = true;
    navigator.serviceWorker.register('/sw.js').catch(() => {
      if (active) {
        setConnectionError('No se pudo instalar el modo de aplicación. Puedes seguir usando Fiscall con conexión.');
      }
    });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setNativeBackgroundSupported(Boolean(window.FiscallNative?.startBackgroundLocation));
  }, []);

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
          && current.requires_password === updated.requires_password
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
    if (participantId) {
      setIsPaused(Boolean(data.find((person) => person.id === participantId)?.paused));
    }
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
        setSelectedGroup(null);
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
    if (!supabase || !groupsLoaded || restoredGroupRef.current || selectedGroup) return;
    restoredGroupRef.current = true;

    const savedGroupId = window.localStorage.getItem(groupStorageKey);
    if (!savedGroupId) return;
    const savedGroup = groups.find((group) => group.id === savedGroupId);
    if (savedGroup) {
      handleSelectGroup(savedGroup);
    } else {
      window.localStorage.removeItem(groupStorageKey);
    }
  }, [groups, groupsLoaded, selectedGroup, supabase]);

  useEffect(() => {
    setQueue([]);
    setJoined(false);
    setIsPaused(false);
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
      setGpsAccuracy(coords.accuracy);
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
          setIsPaused(false);
          setError('Se confirmó que la ubicación permaneció fuera del radio de 30 metros y se quitó tu turno.');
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

  useEffect(() => {
    const nativeBridge = window.FiscallNative;
    if (!nativeBridge?.startBackgroundLocation) return undefined;

    if (!joined || isPaused || !selectedGroupId || !supabase) {
      nativeBridge.stopBackgroundLocation();
      return undefined;
    }

    let active = true;
    const startBackgroundTracking = async () => {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        const session = data.session;
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
        const supabaseKey = (
          process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
          || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
        )?.trim();
        if (!session?.access_token || !session.refresh_token || !supabaseUrl || !supabaseKey) {
          throw new Error('background-location-session-missing');
        }

        if (!active) return;
        nativeBridge.startBackgroundLocation(JSON.stringify({
          groupId: selectedGroupId,
          supabaseUrl,
          supabaseKey,
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
          expiresAt: session.expires_at || 0
        }));
      } catch {
        if (active) {
          setConnectionError('No se pudo iniciar el seguimiento en segundo plano. Mantén Fiscall abierta y revisa sus permisos.');
        }
      }
    };

    const syncBackgroundSession = async () => {
      try {
        const savedSession = JSON.parse(nativeBridge.getBackgroundSession() || '{}');
        if (!savedSession.accessToken || !savedSession.refreshToken) return;

        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (data.session?.access_token === savedSession.accessToken) return;

        const { error: updateError } = await supabase.auth.setSession({
          access_token: savedSession.accessToken,
          refresh_token: savedSession.refreshToken
        });
        if (updateError) throw updateError;
        await refreshQueue();
      } catch {
        if (active) {
          setConnectionError('No se pudo sincronizar la sesión de ubicación. Abre Fiscall con internet para actualizarla.');
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncBackgroundSession();
    };

    startBackgroundTracking();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isPaused, joined, refreshQueue, selectedGroupId, supabase]);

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
    if (busy || !supabase) return;
    if (joined && selectedGroup && !window.confirm(
      'Al cambiar de grupo saldrás de la fila actual. ¿Quieres continuar?'
    )) return;

    setBusy(true);
    setError('');
    try {
      if (joined && selectedGroup && supabase) {
        const { error: leaveError } = await supabase.rpc('leave_turn', {
          p_group_id: selectedGroup.id
        });
        if (leaveError) throw leaveError;
      }

      let savedPasswords = {};
      try {
        savedPasswords = readRememberedGroupPasswords();
      } catch {
        setConnectionError('No se pudo leer la clave recordada; escríbela para entrar al grupo.');
      }
      const savedPassword = savedPasswords[group.id] || '';
      if (group.requires_password && !savedPassword && group.admin_id !== participantId) {
        setPendingGroup(group);
        setAccessPassword('');
        return;
      }

      const { error: accessError } = await supabase.rpc('access_turn_group', {
        p_group_id: group.id,
        p_password: savedPassword || null
      });
      if (accessError) {
        if (getRpcError(accessError) === 'group-password-required') {
          if (savedPassword) {
            try {
              rememberGroupPassword(group.id, '', false);
            } catch {
              setConnectionError('No se pudo borrar la clave guardada que ya no es válida.');
            }
          }
          setPendingGroup(group);
          setAccessPassword('');
          return;
        }
        throw accessError;
      }

      selectGroup(group);
    } catch (selectionError) {
      setError(errorMessage(getRpcError(selectionError)));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenGroup(event) {
    event.preventDefault();
    if (busy || !supabase || !pendingGroup) return;

    setBusy(true);
    setError('');
    try {
      const { error: accessError } = await supabase.rpc('access_turn_group', {
        p_group_id: pendingGroup.id,
        p_password: accessPassword || null
      });
      if (accessError) throw accessError;

      try {
        rememberGroupPassword(
          pendingGroup.id,
          accessPassword,
          rememberAccessPasswordEnabled
        );
      } catch {
        setConnectionError('No se pudo recordar la clave en este teléfono.');
      }

      selectGroup(pendingGroup);
      setPendingGroup(null);
      setAccessPassword('');
    } catch (accessError) {
      setError(errorMessage(getRpcError(accessError)));
    } finally {
      setBusy(false);
    }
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
    setIsPaused(false);
    setPendingGroup(null);
    setError('');
  }

  function selectGroup(group) {
    setSelectedGroup(group);
    setQueue([]);
    setJoined(false);
    setIsPaused(false);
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
    const cleanPassword = groupPassword;
    if (cleanName.length < 2 || cleanName.length > 50) {
      setError(errorMessage('invalid-group-name'));
      return;
    }
    if (cleanPassword && new TextEncoder().encode(cleanPassword).length > 72) {
      setError(errorMessage('invalid-group-password'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const location = await getCurrentPosition();
      setGpsAccuracy(location.accuracy);
      const { data, error: createError } = await supabase.rpc('create_turn_group', {
        p_name: cleanName,
        p_latitude: location.latitude,
        p_longitude: location.longitude,
        p_accuracy: location.accuracy,
        p_password: cleanPassword || null
      });
      if (createError) throw createError;
      if (!data?.id) throw new Error('invalid-group-response');

      setGroupName('');
      setGroupPassword('');
      try {
        rememberGroupPassword(
          data.id,
          cleanPassword,
          rememberGroupPasswordEnabled
        );
      } catch {
        setConnectionError('El grupo se creó, pero no se pudo recordar su clave en este teléfono.');
      }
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
      setGpsAccuracy(location.accuracy);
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
      setIsPaused(false);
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

  async function handlePause() {
    if (busy || !supabase || !selectedGroup) return;
    setBusy(true);
    setError('');
    try {
      const { data, error: pauseError } = await supabase.rpc('pause_turn', {
        p_group_id: selectedGroup.id
      });
      if (pauseError) throw pauseError;
      if (!Array.isArray(data)) throw new Error('invalid-queue-response');

      setQueue(data);
      setIsPaused(true);
      setConnectionError('');
    } catch (pauseError) {
      setError(errorMessage(getRpcError(pauseError)));
    } finally {
      setBusy(false);
    }
  }

  async function handleResume() {
    if (busy || !supabase || !selectedGroup) return;
    setBusy(true);
    setError('');
    try {
      const location = await getCurrentPosition();
      setGpsAccuracy(location.accuracy);
      const { data, error: resumeError } = await supabase.rpc('resume_turn', {
        p_group_id: selectedGroup.id,
        p_latitude: location.latitude,
        p_longitude: location.longitude,
        p_accuracy: location.accuracy
      });
      if (resumeError) throw resumeError;
      if (!Array.isArray(data)) throw new Error('invalid-queue-response');

      setQueue(data);
      setIsPaused(false);
      setJoined(true);
      setConnectionError('');
    } catch (resumeError) {
      if (resumeError.message === 'geolocation-unavailable') {
        setError(errorMessage('geolocation-unavailable'));
      } else if (resumeError.code === 1) {
        setError(errorMessage('location-permission'));
      } else if (resumeError.code === 2 || resumeError.code === 3) {
        setError(errorMessage('location-unavailable'));
      } else {
        setError(errorMessage(getRpcError(resumeError)));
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
      setIsPaused(false);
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
      setIsPaused(false);
      await refreshGroups();
    } catch (deleteError) {
      setError(errorMessage(getRpcError(deleteError)));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveGroupPassword(event) {
    event.preventDefault();
    if (busy || !supabase || !selectedGroup || !isGroupAdmin) return;

    if (adminPassword && new TextEncoder().encode(adminPassword).length > 72) {
      setError(errorMessage('invalid-group-password'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const { data, error: passwordError } = await supabase.rpc('set_turn_group_password', {
        p_group_id: selectedGroup.id,
        p_password: adminPassword || null
      });
      if (passwordError) throw passwordError;
      if (typeof data !== 'boolean') throw new Error('invalid-password-response');

      try {
        rememberGroupPassword(
          selectedGroup.id,
          adminPassword,
          rememberAdminPasswordEnabled
        );
      } catch {
        setConnectionError('La clave se actualizó, pero no se pudo recordar en este teléfono.');
      }

      const updatedGroup = { ...selectedGroup, requires_password: data };
      setSelectedGroup(updatedGroup);
      setGroups((current) => current.map((group) => (
        group.id === updatedGroup.id
          ? { ...group, requires_password: data }
          : group
      )));
      setAdminPassword('');
      setError('');
      try {
        await refreshGroups();
      } catch {
        setConnectionError('La clave se guardó, pero no se pudo actualizar la lista de grupos.');
      }
    } catch (passwordError) {
      setError(errorMessage(getRpcError(passwordError)));
    } finally {
      setBusy(false);
    }
  }

  const filteredGroups = groups.filter((group) => (
    group.name.toLocaleLowerCase().includes(groupSearch.trim().toLocaleLowerCase())
  ));
  const isGroupAdmin = Boolean(selectedGroup && selectedGroup.admin_id === participantId);
  const firstInLine = queue.find((person) => !person.paused);
  const position = queue.findIndex((person) => person.id === participantId) + 1;

  return (
    <main className="page-shell">
      <section className="queue-card" aria-labelledby="page-title">
        <header className="page-header">
          <div className="brand-icon" aria-hidden="true">T</div>
          <p className="eyebrow">Fila en vivo</p>
          <h1 id="page-title">Fiscall</h1>
          <p className="subtitle">Organiza y consulta turnos por grupo.</p>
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
                <label htmlFor="group-password">Clave del grupo (opcional)</label>
                <input
                  id="group-password"
                  type="password"
                  value={groupPassword}
                  onChange={(event) => {
                    setGroupPassword(event.target.value);
                    setError('');
                  }}
                  maxLength={72}
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Mínimo 6 caracteres"
                />
                <label className="checkbox-label" htmlFor="remember-created-password">
                  <input
                    id="remember-created-password"
                    type="checkbox"
                    checked={rememberGroupPasswordEnabled}
                    onChange={(event) => setRememberGroupPasswordEnabled(event.target.checked)}
                  />
                  Recordar la clave en este teléfono
                </label>
                <button className="button" type="submit" disabled={busy || !participantId}>
                  {busy ? 'Buscando ubicación precisa…' : 'Crear grupo en mi ubicación'}
                </button>
                <p className="hint">
                  Se solicita ubicación de alta precisión por hasta 8 segundos y se usa la mejor lectura recibida.
                  Google Maps no puede mejorar la precisión del GPS del teléfono.
                </p>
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
                        {group.requires_password ? 'Entrar con clave' : 'Entrar'}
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
              {pendingGroup && (
                <form className="join-form group-access-form" onSubmit={handleOpenGroup}>
                    <h3>Clave para {pendingGroup.name}</h3>
                    <label htmlFor="access-group-password">Clave del grupo</label>
                    <input
                      id="access-group-password"
                      type="password"
                      value={accessPassword}
                      onChange={(event) => {
                        setAccessPassword(event.target.value);
                        setError('');
                      }}
                      minLength={6}
                      maxLength={72}
                      autoComplete="current-password"
                      autoFocus
                      required
                    />
                    <label className="checkbox-label" htmlFor="remember-access-password">
                      <input
                        id="remember-access-password"
                        type="checkbox"
                        checked={rememberAccessPasswordEnabled}
                        onChange={(event) => setRememberAccessPasswordEnabled(event.target.checked)}
                      />
                      Recordar la clave en este teléfono
                    </label>
                    <button className="button" type="submit" disabled={busy}>
                      {busy ? 'Validando clave…' : 'Entrar al grupo'}
                    </button>
                    <button
                      className="text-button"
                      type="button"
                      onClick={() => {
                        setPendingGroup(null);
                        setAccessPassword('');
                        setError('');
                      }}
                      disabled={busy}
                    >
                      Cancelar
                    </button>
                    <p className="hint">
                      Si la recuerdas, se guarda solo en este teléfono y navegador.
                    </p>
                </form>
              )}
            </section>
          </>
        ) : (
          <>
            <section className="selected-group-card">
              <div>
                <span className="first-label">GRUPO SELECCIONADO</span>
                <h2>{selectedGroup.name}</h2>
                <p>
                  Entrada y reanudación hasta 50 m · salida al confirmar que estás fuera de 30 m
                  {selectedGroup.requires_password ? ' · Grupo protegido' : ''}
                </p>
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
              <strong>
                {firstInLine?.name || (queue.length ? 'Todos están en pausa' : 'La fila está vacía')}
              </strong>
              <span>
                {firstInLine
                  ? firstInLine.id === participantId ? '¡Te toca a ti!' : 'Es la primera persona de la fila.'
                  : queue.length ? 'La fila continúa cuando alguien reanude su turno.' : 'Marca tu turno para comenzar.'}
              </span>
            </section>

            {joined ? (
              <section className="my-turn">
                <div className="position-badge">
                  <span>Tu posición en {selectedGroup.name}</span>
                  <strong>#{position || '—'}</strong>
                </div>
                <p>
                  {isPaused
                    ? 'Tu turno está en pausa y conserva su lugar aunque salgas de la zona. Vuelve dentro de 50 m para reanudarlo.'
                    : nativeBackgroundSupported && gpsActive
                    ? 'GPS activo: el servicio de Fiscall seguirá comprobando tu ubicación mientras veas su notificación.'
                    : gpsActive
                    ? 'GPS activo: mantén esta página abierta mientras esperas.'
                    : nativeBackgroundSupported
                    ? 'Activa el GPS; el APK mantiene la supervisión mientras veas la notificación de Fiscall.'
                    : 'Activa el GPS y mantén esta página abierta mientras esperas.'}
                </p>
                {!isPaused && nativeBackgroundSupported && (
                  <p className="hint">
                    En este APK, la ubicación sigue supervisándose en segundo plano mientras aparezca la notificación de Fiscall.
                  </p>
                )}
                <div className="turn-actions">
                  <button
                    className={isPaused ? 'button' : 'button button-secondary'}
                    type="button"
                    onClick={isPaused ? handleResume : handlePause}
                    disabled={busy}
                  >
                    {busy
                      ? isPaused ? 'Comprobando ubicación…' : 'Pausando…'
                      : isPaused ? 'Reanudar mi turno' : 'Pausar mi turno'}
                  </button>
                  <button className="text-button leave-turn-button" type="button" onClick={handleLeave} disabled={busy}>
                    Salir definitivamente de la fila
                  </button>
                </div>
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
                  {busy ? 'Buscando ubicación precisa…' : 'Marcar mi turno'}
                </button>
                <p className="hint">
                  Para entrar, la ubicación estimada debe quedar a 50 metros o menos del centro.
                  Para evitar falsas salidas, el GPS debe confirmar durante varios segundos que estás fuera de 30 metros antes de quitar el turno. Reunimos varias lecturas para marcar.
                  {gpsAccuracy !== null ? ` Última precisión reportada: ±${Math.round(gpsAccuracy)} m.` : ''}
                  {' '}Tu nombre se guarda en este teléfono.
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
                      {person.paused
                        ? <span className="paused-badge">En pausa</span>
                        : index === queue.findIndex((entry) => !entry.paused) && <span className="up-next">Ahora</span>}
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
                <h3>Administrar grupo</h3>
                <p>Solo tú puedes cambiar la clave o eliminar este grupo y todos sus turnos.</p>
                <form className="join-form admin-password-form" onSubmit={handleSaveGroupPassword}>
                  <label htmlFor="admin-group-password">
                    {selectedGroup.requires_password ? 'Cambiar clave del grupo' : 'Proteger el grupo con clave'}
                  </label>
                  <input
                    id="admin-group-password"
                    type="password"
                    value={adminPassword}
                    onChange={(event) => {
                      setAdminPassword(event.target.value);
                      setError('');
                    }}
                    minLength={6}
                    maxLength={72}
                    autoComplete="new-password"
                    placeholder={selectedGroup.requires_password ? 'Escribe una nueva clave' : 'Mínimo 6 caracteres'}
                  />
                  <label className="checkbox-label" htmlFor="remember-admin-password">
                    <input
                      id="remember-admin-password"
                      type="checkbox"
                      checked={rememberAdminPasswordEnabled}
                      onChange={(event) => setRememberAdminPasswordEnabled(event.target.checked)}
                    />
                    Recordar la clave en este teléfono
                  </label>
                  <button className="button button-secondary" type="submit" disabled={busy}>
                    {busy ? 'Guardando…' : 'Guardar clave'}
                  </button>
                  <p className="hint">Deja la clave vacía para quitar la protección.</p>
                </form>
                <button className="button danger-button" type="button" onClick={handleDeleteGroup} disabled={busy}>
                  Eliminar grupo y sus turnos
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
          {selectedGroup && <p>Entrada hasta 50 m · salida con varias lecturas GPS confirmadas fuera de 30 m · las pausas conservan el lugar.</p>}
          <p className="credits">
            Creador por Jaguar Software By DBay
            <span>Desarrollo asistido por Copilot</span>
          </p>
        </footer>
      </section>
    </main>
  );
}
