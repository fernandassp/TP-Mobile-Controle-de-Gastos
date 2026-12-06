import { subscribeToNetworkChanges } from './networkMonitor';
import { syncPendingLaunches, type SyncResult } from './syncService';
import { setSyncStatus } from './syncStatusStore';

let unsubscribeNetwork: (() => void) | null = null;
let currentUserId: string | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let requestTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let execucaoAtual: Promise<SyncResult | null> | null = null;
let geracao = 0;

const RETRY_DELAYS = [5000, 15000, 30000];
const REQUEST_SYNC_DELAY = 600;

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

function synchronize(): Promise<SyncResult | null> {
  if (!currentUserId) {
    return Promise.resolve(null);
  }

  if (execucaoAtual) {
    return execucaoAtual;
  }

  const minhaGeracao = ++geracao;

  const execucao = (async (): Promise<SyncResult | null> => {
    try {
      const result = await syncPendingLaunches();

      if (result.falhas > 0 || result.pendentes > 0) {
        scheduleRetry();
      } else {
        retryAttempt = 0;
        cancelRetry();
      }

      return result;
    } catch (error) {
      setSyncStatus('error');
      console.error('Erro na sincronização automática:', error);
      scheduleRetry();
      return null;
    } finally {
      if (geracao === minhaGeracao) {
        execucaoAtual = null;
      }
    }
  })();

  execucaoAtual = execucao;

  return execucao;
}

export function startSyncManager(userId: string): () => void {
  if (!userId.trim()) {
    throw new Error('É necessário informar um usuário para iniciar a sincronização.');
  }

  stopSyncManager();

  currentUserId = userId;
  retryAttempt = 0;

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

/**
 * Agenda uma sincronização curta após uma alteração local (criar, editar ou
 * excluir). O debounce evita vários envios quando uma tela salva em sequência.
 */
export function requestSync(delay = REQUEST_SYNC_DELAY): void {
  if (!currentUserId) {
    return;
  }

  if (requestTimer) {
    clearTimeout(requestTimer);
  }

  requestTimer = setTimeout(() => {
    requestTimer = null;
    void synchronize();
  }, delay);
}

/** Força uma sincronização agora e devolve o resultado (usado na tela de ajustes). */
export function syncNow(): Promise<SyncResult | null> {
  if (requestTimer) {
    clearTimeout(requestTimer);
    requestTimer = null;
  }

  return synchronize();
}

export function stopSyncManager(): void {
  if (unsubscribeNetwork) {
    unsubscribeNetwork();
    unsubscribeNetwork = null;
  }

  cancelRetry();

  if (requestTimer) {
    clearTimeout(requestTimer);
    requestTimer = null;
  }

  currentUserId = null;
  retryAttempt = 0;
  execucaoAtual = null;
  geracao++;
}
