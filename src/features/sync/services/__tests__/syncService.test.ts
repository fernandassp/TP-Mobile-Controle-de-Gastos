
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import { auth } from '../../../../config/firebase';
import { runDatabaseOperation } from '../../../../database';
import { doc, setDoc } from 'firebase/firestore';

import { getNetworkStatus } from '../networkMonitor';
import { getSyncStatus, setSyncStatus } from '../syncStatusStore';
import { syncPendingLaunches } from '../syncService';

jest.mock('../../../../config/firebase', () => ({
  auth: { currentUser: { uid: 'usuario-1' } },
  db: {},
}));

jest.mock('../../../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('../networkMonitor', () => ({
  getNetworkStatus: jest.fn(),
}));

jest.mock('firebase/firestore', () => ({
  doc: jest.fn(),
  setDoc: jest.fn(),
}));

jest.mock('../deviceService', () => ({
  registerDevice: jest.fn().mockImplementation(async () => ({
    id: 'device-1',
    userId: 'usuario-1',
    name: 'Dispositivo de teste',
    platform: 'android',
    osVersion: 'Test',
    lastSyncAt: null,
  })),
}));


type LancamentoFake = {
  id_lancamento: string;
  id_usuario: string;
  id_categoria: string;
  tipo: 'receita' | 'despesa';
  valor: number;
  data: string;
  descricao: string;
  data_criacao: string | null;
  data_atualizacao: string | null;
  excluido: number;
  status_sincronizacao: string;
};

class BancoSqliteFake {
  lancamentos: LancamentoFake[] = [];
  logs: {
    id_log: string;
    id_dispositivo: string;
    data_hora: string;
    status: string;
    qtd_registros: number;
  }[] = [];

  ultimaSincronizacao: string | null = null;

  async withTransactionAsync(callback: () => Promise<void>) {
    await callback();
  }

  async getAllAsync<T>(): Promise<T[]> {
    return this.lancamentos
      .filter((item) => item.status_sincronizacao === 'pendente')
      .map(({ status_sincronizacao, ...item }) => item as T);
  }

  async runAsync(sql: string, ...params: (string | number | null)[]) {
    if (sql.includes('UPDATE LANCAMENTO')) {
      const [id, userId, dataAtualizacao] = params;

      const lancamento = this.lancamentos.find(
        (item) =>
          item.id_lancamento === id &&
          item.id_usuario === userId &&
          item.status_sincronizacao === 'pendente' &&
          item.data_atualizacao === dataAtualizacao,
      );

      if (lancamento) {
        lancamento.status_sincronizacao = 'sincronizado';
        return { changes: 1 };
      }

      return { changes: 0 };
    }

    if (sql.includes('INSERT INTO LOG_SINCRONIZACAO')) {
      const [id, deviceId, dataHora, status, quantidade] = params;

      this.logs.push({
        id_log: String(id),
        id_dispositivo: String(deviceId),
        data_hora: String(dataHora),
        status: String(status),
        qtd_registros: Number(quantidade),
      });

      return { changes: 1 };
    }

    if (sql.includes('UPDATE DISPOSITIVO')) {
      const [dataHora] = params;
      this.ultimaSincronizacao = String(dataHora);
      return { changes: 1 };
    }

    throw new Error(`Consulta SQL inesperada: ${sql}`);
  }

  async getFirstAsync<T>(): Promise<T> {
    const total = this.lancamentos.filter(
      (item) => item.status_sincronizacao === 'pendente',
    ).length;

    return { total } as T;
  }
}

describe('syncService', () => {
  let banco: BancoSqliteFake;

  const executarOperacao = jest.mocked(runDatabaseOperation);
  const obterRede = jest.mocked(getNetworkStatus);
  const enviarDocumento = setDoc as unknown as jest.Mock<(reference: unknown, data: unknown) => Promise<void>>;
  const obterDocumento = doc as unknown as jest.Mock;

  const usuarioAutenticado = auth as unknown as {
    currentUser: { uid: string } | null;
  };

  const lancamento: LancamentoFake = {
    id_lancamento: 'lancamento-123',
    id_usuario: 'usuario-1',
    id_categoria: 'categoria-1',
    tipo: 'despesa',
    valor: 50,
    data: '2026-12-01T10:00:00.000Z',
    descricao: 'Compra de teste',
    data_criacao: '2026-12-01T10:00:00.000Z',
    data_atualizacao: '2026-12-01T10:00:00.000Z',
    excluido: 0,
    status_sincronizacao: 'pendente',
  };

  beforeEach(() => {
    jest.clearAllMocks();

    banco = new BancoSqliteFake();
    banco.lancamentos = [{ ...lancamento }];

    usuarioAutenticado.currentUser = { uid: 'usuario-1' };

    setSyncStatus('offline');

    obterRede.mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    });

    obterDocumento.mockReturnValue('documento-fake' as never);
    enviarDocumento.mockResolvedValue(undefined);

    executarOperacao.mockImplementation(
      <T>(operacao: (database: SQLiteDatabase) => Promise<T>) =>
        operacao(banco as unknown as SQLiteDatabase),
    );
  });

  test('envia lançamentos pendentes para o Firestore', async () => {
    const resultado = await syncPendingLaunches();

    expect(resultado).toEqual({
      enviados: 1,
      falhas: 0,
      pendentes: 0,
    });

    expect(obterDocumento).toHaveBeenCalledWith(
      {},
      'users',
      'usuario-1',
      'lancamentos',
      'lancamento-123',
    );

    expect(enviarDocumento).toHaveBeenCalledWith(
      'documento-fake',
      expect.objectContaining({
        id_lancamento: 'lancamento-123',
        descricao: 'Compra de teste',
      }),
    );

    expect(banco.lancamentos[0].status_sincronizacao).toBe(
      'sincronizado',
    );

    expect(getSyncStatus()).toBe('synced');

    expect(banco.logs).toHaveLength(1);
expect(banco.logs[0].status).toBe('sucesso');
expect(banco.logs[0].id_dispositivo).toBe('device-1');
expect(banco.logs[0].qtd_registros).toBe(1);
expect(banco.ultimaSincronizacao).not.toBeNull();
  });

  test('envia também lançamentos excluídos logicamente', async () => {
    banco.lancamentos[0].excluido = 1;

    const resultado = await syncPendingLaunches();

    expect(resultado.enviados).toBe(1);

    expect(enviarDocumento).toHaveBeenCalledWith(
      'documento-fake',
      expect.objectContaining({
        excluido: 1,
      }),
    );
  });

  test('não envia lançamentos quando está sem conexão', async () => {
    obterRede.mockResolvedValue({
      isConnected: false,
      isInternetReachable: false,
    });

    const resultado = await syncPendingLaunches();

    expect(resultado).toEqual({
      enviados: 0,
      falhas: 0,
      pendentes: 0,
    });

    expect(enviarDocumento).not.toHaveBeenCalled();
    expect(banco.lancamentos[0].status_sincronizacao).toBe('pendente');
    expect(getSyncStatus()).toBe('offline');
  });

  test('mantém o lançamento pendente quando o envio falha', async () => {
    enviarDocumento.mockRejectedValue(
      new Error('Falha simulada no Firestore'),
    );

    const resultado = await syncPendingLaunches();

    expect(resultado).toEqual({
      enviados: 0,
      falhas: 1,
      pendentes: 1,
    });

    expect(banco.lancamentos[0].status_sincronizacao).toBe('pendente');
    expect(getSyncStatus()).toBe('error');
  });

  test('rejeita a sincronização sem usuário autenticado', async () => {
    usuarioAutenticado.currentUser = null;

    await expect(syncPendingLaunches()).rejects.toThrow(
      'É necessário estar autenticado para sincronizar.',
    );

    expect(enviarDocumento).not.toHaveBeenCalled();
    expect(getSyncStatus()).toBe('error');

    
  });
});
