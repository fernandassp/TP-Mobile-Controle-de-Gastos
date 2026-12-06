export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export type SyncState = {
  status: SyncStatus;
  /** Registros locais que ainda não chegaram ao Firestore. */
  pendentes: number;
  /** ISO 8601 da última sincronização concluída com sucesso (total ou parcial). */
  ultimaSincronizacao: string | null;
};

let currentState: SyncState = {
  status: 'offline',
  pendentes: 0,
  ultimaSincronizacao: null,
};

const statusListeners = new Set<(status: SyncStatus) => void>();
const stateListeners = new Set<(state: SyncState) => void>();

export function getSyncStatus(): SyncStatus {
  return currentState.status;
}

export function getSyncState(): SyncState {
  return { ...currentState };
}

function notificarStatus(): void {
  statusListeners.forEach((listener) => listener(currentState.status));
}

function notificarEstado(): void {
  const snapshot = getSyncState();
  stateListeners.forEach((listener) => listener(snapshot));
}

export function setSyncStatus(status: SyncStatus): void {
  if (currentState.status === status) return;

  currentState = { ...currentState, status };
  notificarStatus();
  notificarEstado();
}

export function setPendingCount(pendentes: number): void {
  const total = Math.max(0, Math.trunc(pendentes));
  if (currentState.pendentes === total) return;

  currentState = { ...currentState, pendentes: total };
  notificarEstado();
}

export function setLastSyncAt(ultimaSincronizacao: string | null): void {
  if (currentState.ultimaSincronizacao === ultimaSincronizacao) return;

  currentState = { ...currentState, ultimaSincronizacao };
  notificarEstado();
}

export function resetSyncStatus(): void {
  currentState = {
    status: 'offline',
    pendentes: 0,
    ultimaSincronizacao: null,
  };
  notificarStatus();
  notificarEstado();
}

export function subscribeToSyncStatus(
  listener: (status: SyncStatus) => void
): () => void {
  statusListeners.add(listener);

  return () => {
    statusListeners.delete(listener);
  };
}

export function subscribeToSyncState(
  listener: (state: SyncState) => void
): () => void {
  stateListeners.add(listener);

  return () => {
    stateListeners.delete(listener);
  };
}
