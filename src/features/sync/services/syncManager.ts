
import { subscribeToNetworkChanges } from './networkMonitor';
import { syncPendingLaunches } from './syncService';
import { setSyncStatus } from './syncStatusStore';

let unsubscribeNetwork: (() => void) | null = null;
let currentUserId: string | null = null;
let isSyncing = false;

export function startSyncManager(userId: string): () => void {
  if (!userId.trim()) {
    throw new Error('É necessário informar um usuário para iniciar a sincronização.');
  }

  stopSyncManager();

  currentUserId = userId;

  async function synchronize() {
    if (!currentUserId || isSyncing) {
      return;
    }

    isSyncing = true;

    try {
      await syncPendingLaunches();
    } catch (error) {
      setSyncStatus('error');
      console.error('Erro na sincronização automática:', error);
    } finally {
      isSyncing = false;
    }
  }

  unsubscribeNetwork = subscribeToNetworkChanges((network) => {
    const isOnline =
      network.isConnected &&
      network.isInternetReachable !== false;

    if (isOnline) {
      void synchronize();
    } else {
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

  currentUserId = null;
  isSyncing = false;
}
