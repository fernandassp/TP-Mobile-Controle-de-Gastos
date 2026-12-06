
import { subscribeToNetworkChanges } from './networkMonitor';
import { syncPendingLaunches } from './syncService';
import { setSyncStatus } from './syncStatusStore';

let unsubscribeNetwork: (() => void) | null = null;
let currentUserId: string | null = null;
let isSyncing = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

const RETRY_DELAYS = [5000, 15000, 30000];

export function startSyncManager(userId: string): () => void {
  if (!userId.trim()) {
    throw new Error('É necessário informar um usuário para iniciar a sincronização.');
  }

  stopSyncManager();

  currentUserId = userId;
  retryAttempt = 0;

  function cancelRetry(): void {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function scheduleRetry(): void {
    if (!currentUserId || retryTimer) {
      return;
    }

    if (retryAttempt >= RETRY_DELAYS.length) {
      console.warn('[SYNC] Limite de novas tentativas atingido.');
      return;
    }

    const delay = RETRY_DELAYS[retryAttempt];
    retryAttempt++;

    console.log(`[SYNC] Nova tentativa em ${delay / 1000} segundos.`);

    retryTimer = setTimeout(() => {
      retryTimer = null;
      void synchronize();
    }, delay);
  }

  async function synchronize(): Promise<void> {
    if (!currentUserId || isSyncing) {
      return;
    }

    isSyncing = true;

    try {
      const result = await syncPendingLaunches();

      if (result.falhas > 0 || result.pendentes > 0) {
        scheduleRetry();
      } else {
        retryAttempt = 0;
        cancelRetry();
      }
    } catch (error) {
      setSyncStatus('error');
      console.error('Erro na sincronização automática:', error);
      scheduleRetry();
    } finally {
      isSyncing = false;
    }
  }

  unsubscribeNetwork = subscribeToNetworkChanges((network) => {
    const isOnline =
      network.isConnected &&
      network.isInternetReachable !== false;

    if (isOnline) {
      cancelRetry();
      void synchronize();
    } else {
      cancelRetry();
      setSyncStatus('offline');
    }
  });

  void synchronize();

  return stopSyncManager;
}

export function stopSyncManager(): void {
  if (unsubscribeNetwork) {
    unsubscribeNetwork();
    unsubscribeNetwork = null;
  }

  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  currentUserId = null;
  retryAttempt = 0;
  isSyncing = false;
}
