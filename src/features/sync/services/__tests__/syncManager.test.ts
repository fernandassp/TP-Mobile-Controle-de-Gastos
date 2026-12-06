
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

import type { NetworkStatus } from '../networkMonitor';
import { subscribeToNetworkChanges } from '../networkMonitor';
import { syncPendingLaunches } from '../syncService';
import { setSyncStatus } from '../syncStatusStore';
import {
  startSyncManager,
  stopSyncManager,
} from '../syncManager';

jest.mock('../networkMonitor', () => ({
  subscribeToNetworkChanges: jest.fn(),
}));

jest.mock('../syncService', () => ({
  syncPendingLaunches: jest.fn(),
}));

jest.mock('../syncStatusStore', () => ({
  setSyncStatus: jest.fn(),
}));

describe('syncManager', () => {
  let callbackRede: ((status: NetworkStatus) => void) | undefined;
  const cancelarMonitoramento = jest.fn();

  beforeEach(() => {
    stopSyncManager();
    jest.clearAllMocks();

    callbackRede = undefined;

    jest.mocked(syncPendingLaunches).mockResolvedValue({
      enviados: 0,
      recebidos: 0,
      conflitos: 0,
      falhas: 0,
      pendentes: 0,
    });

    jest.mocked(subscribeToNetworkChanges).mockImplementation(
      (callback) => {
        callbackRede = callback;
        return cancelarMonitoramento;
      },
    );
  });

  test('deve iniciar a sincronização ao ativar o gerenciador', () => {
    startSyncManager('usuario-1');

    expect(syncPendingLaunches).toHaveBeenCalledTimes(1);
  });

  test('deve sincronizar quando a conexão voltar', () => {
    startSyncManager('usuario-1');

    callbackRede?.({
      isConnected: true,
      isInternetReachable: true,
    });

    expect(syncPendingLaunches).toHaveBeenCalled();
  });

  test('deve atualizar o status para offline quando perder conexão', () => {
    startSyncManager('usuario-1');

    callbackRede?.({
      isConnected: false,
      isInternetReachable: false,
    });

    expect(setSyncStatus).toHaveBeenCalledWith('offline');
  });

  test('deve cancelar o monitoramento ao parar o gerenciador', () => {
    const parar = startSyncManager('usuario-1');

    parar();

    expect(cancelarMonitoramento).toHaveBeenCalledTimes(1);
  });

  test('deve rejeitar usuário vazio', () => {
    expect(() => startSyncManager('')).toThrow();
  });

  test('deve tentar novamente quando houver lançamentos pendentes', async () => {
  jest.useFakeTimers();

  jest.mocked(syncPendingLaunches)
    .mockResolvedValueOnce({
      enviados: 0,
      recebidos: 0,
      conflitos: 0,
      falhas: 1,
      pendentes: 1,
    })
    .mockResolvedValue({
      enviados: 1,
      recebidos: 0,
      conflitos: 0,
      falhas: 0,
      pendentes: 0,
    });

  startSyncManager('usuario-1');

  await jest.advanceTimersByTimeAsync(5000);

  expect(syncPendingLaunches).toHaveBeenCalledTimes(2);

  jest.useRealTimers();
});

test('deve cancelar nova tentativa ao parar o gerenciador', async () => {
  jest.useFakeTimers();

  jest.mocked(syncPendingLaunches).mockResolvedValue({
    enviados: 0,
    recebidos: 0,
    conflitos: 0,
    falhas: 1,
    pendentes: 1,
  });

  const parar = startSyncManager('usuario-1');

  await Promise.resolve();

  parar();

  await jest.advanceTimersByTimeAsync(5000);

  expect(syncPendingLaunches).toHaveBeenCalledTimes(1);

  jest.useRealTimers();
});

test('deve cancelar nova tentativa quando perder conexão', async () => {
  jest.useFakeTimers();

  jest.mocked(syncPendingLaunches).mockResolvedValue({
    enviados: 0,
    recebidos: 0,
    conflitos: 0,
    falhas: 1,
    pendentes: 1,
  });

  startSyncManager('usuario-1');

  await Promise.resolve();

  callbackRede?.({
    isConnected: false,
    isInternetReachable: false,
  });

  await jest.advanceTimersByTimeAsync(5000);

  expect(syncPendingLaunches).toHaveBeenCalledTimes(1);

  stopSyncManager();
  jest.useRealTimers();
});

test('deve respeitar o limite de três novas tentativas', async () => {
  jest.useFakeTimers();

  jest.mocked(syncPendingLaunches).mockResolvedValue({
    enviados: 0,
    recebidos: 0,
    conflitos: 0,
    falhas: 1,
    pendentes: 1,
  });

  startSyncManager('usuario-1');

  await jest.advanceTimersByTimeAsync(0);
  await jest.advanceTimersByTimeAsync(5000);
  await jest.advanceTimersByTimeAsync(15000);
  await jest.advanceTimersByTimeAsync(30000);
  await jest.advanceTimersByTimeAsync(60000);

  expect(syncPendingLaunches).toHaveBeenCalledTimes(4);

  stopSyncManager();
  jest.useRealTimers();
});
});
