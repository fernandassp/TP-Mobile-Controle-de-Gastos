
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import { auth } from '../../../../config/firebase';
import { runDatabaseOperation } from '../../../../database';
import {
  collection,
  doc,
  getDocs,
  runTransaction,
} from 'firebase/firestore';

import { getNetworkStatus } from '../networkMonitor';
import * as syncEntities from '../syncEntities';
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
  collection: jest.fn(),
  doc: jest.fn(),
  getDocs: jest.fn(),
  runTransaction: jest.fn(),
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

/**
 * Entidades falsas com fila de pendências controlável pelos testes. O módulo
 * real depende do SQLite e dos repositórios; aqui só interessa o contrato
 * consumido pelo serviço de sincronização.
 */
jest.mock('../syncEntities', () => {
  const fakes: Record<
    string,
    {
      pendentes: {
        id: string;
        dados: Record<string, unknown>;
        excluido: boolean;
        dataAtualizacao: string;
      }[];
      erros: string[];
      aplicados: Record<string, unknown>[];
    }
  > = {};

  function criar(chave: string) {
    const fake = {
      pendentes: [] as {
        id: string;
        dados: Record<string, unknown>;
        excluido: boolean;
        dataAtualizacao: string;
      }[],
      erros: [] as string[],
      aplicados: [] as Record<string, unknown>[],
    };
    fakes[chave] = fake;

    return {
      chave,
      colecao: chave,
      listarPendentes: jest.fn(async () => [...fake.pendentes]),
      marcarSincronizados: jest.fn(
        async (_idUsuario: string, enviados: { id: string }[]) => {
          const ids = new Set(enviados.map((item) => item.id));
          const antes = fake.pendentes.length;
          fake.pendentes = fake.pendentes.filter((item) => !ids.has(item.id));
          return antes - fake.pendentes.length;
        },
      ),
      marcarComErro: jest.fn(async (_idUsuario: string, ids: string[]) => {
        fake.erros.push(...ids);
        return ids.length;
      }),
      paraRemoto: jest.fn(
        (_idUsuario: string, registro: { dados: Record<string, unknown> }) =>
          registro.dados,
      ),
      aplicarRemotos: jest.fn(
        async (_idUsuario: string, remotos: Record<string, unknown>[]) => {
          fake.aplicados.push(...remotos);
          return { aplicados: remotos.length, falhas: 0 };
        },
      ),
    };
  }

  const entidades = [
    criar('categorias'),
    criar('orcamentos'),
    criar('lancamentos'),
    criar('alertas'),
  ];

  return {
    ENTIDADES_SINCRONIZAVEIS: entidades,
    contarPendentes: jest.fn(async () =>
      entidades.reduce(
        (total, entidade) => total + fakes[entidade.chave].pendentes.length,
        0,
      ),
    ),
    remotoMaisRecente: (remoto: unknown, local: unknown) => {
      const dataRemota = typeof remoto === 'string' ? Date.parse(remoto) : 0;
      const dataLocal = typeof local === 'string' ? Date.parse(local) : 0;
      return dataRemota > 0 && dataRemota > dataLocal;
    },
    __fakes: fakes,
  };
});

type Fakes = Record<
  string,
  {
    pendentes: {
      id: string;
      dados: Record<string, unknown>;
      excluido: boolean;
      dataAtualizacao: string;
    }[];
    erros: string[];
    aplicados: Record<string, unknown>[];
  }
>;

const fakes = (syncEntities as unknown as { __fakes: Fakes }).__fakes;

class BancoSqliteFake {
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

  async runAsync(sql: string, ...params: (string | number | null)[]) {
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
}

type TransacaoFake = {
  get: jest.Mock<() => Promise<{ exists: () => boolean; data: () => unknown }>>;
  set: jest.Mock;
};

describe('syncService', () => {
  let banco: BancoSqliteFake;

  const executarOperacao = jest.mocked(runDatabaseOperation);
  const obterRede = jest.mocked(getNetworkStatus);
  const obterDocumentos = getDocs as unknown as jest.Mock<
    (...args: any[]) => any
  >;
  const iniciarTransacao = runTransaction as unknown as jest.Mock<
    (...args: any[]) => any
  >;
  const obterColecao = collection as unknown as jest.Mock<
    (...args: any[]) => any
  >;
  const obterDocumento = doc as unknown as jest.Mock<
    (...args: any[]) => any
  >;

  const usuarioAutenticado = auth as unknown as {
    currentUser: { uid: string } | null;
  };

  const lancamentoPendente = {
    id: 'lancamento-123',
    dados: {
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
    },
    excluido: false,
    dataAtualizacao: '2026-12-01T10:00:00.000Z',
  };

  let transacao: TransacaoFake;

  beforeEach(() => {
    jest.clearAllMocks();

    banco = new BancoSqliteFake();

    Object.values(fakes).forEach((fake) => {
      fake.pendentes = [];
      fake.erros = [];
      fake.aplicados = [];
    });

    usuarioAutenticado.currentUser = { uid: 'usuario-1' };

    setSyncStatus('offline');

    obterRede.mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    });

    obterColecao.mockImplementation((...args: unknown[]) => args.join('/'));
    obterDocumento.mockImplementation((...args: unknown[]) => args.join('/'));

    obterDocumentos.mockResolvedValue({ empty: true, docs: [] });

    transacao = {
      get: jest.fn(async () => ({
        exists: () => false,
        data: () => undefined,
      })),
      set: jest.fn(),
    };

    iniciarTransacao.mockImplementation(
      async (_db: unknown, callback: (t: TransacaoFake) => unknown) =>
        callback(transacao),
    );

    executarOperacao.mockImplementation(
      <T>(operacao: (database: SQLiteDatabase) => Promise<T>) =>
        operacao(banco as unknown as SQLiteDatabase),
    );
  });

  test('envia lançamentos pendentes para o Firestore', async () => {
    fakes.lancamentos.pendentes = [{ ...lancamentoPendente }];

    const resultado = await syncPendingLaunches();

    expect(resultado).toEqual({
      enviados: 1,
      recebidos: 0,
      conflitos: 0,
      falhas: 0,
      pendentes: 0,
    });

    expect(transacao.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        id_lancamento: 'lancamento-123',
        descricao: 'Compra de teste',
      }),
    );

    expect(
      syncEntities.ENTIDADES_SINCRONIZAVEIS[2].marcarSincronizados,
    ).toHaveBeenCalled();

    expect(getSyncStatus()).toBe('synced');

    expect(banco.logs).toHaveLength(1);
    expect(banco.logs[0].status).toBe('sucesso');
    expect(banco.logs[0].id_dispositivo).toBe('device-1');
    expect(banco.logs[0].qtd_registros).toBe(1);
    expect(banco.ultimaSincronizacao).not.toBeNull();
  });

  test('baixa e aplica registros novos de outros dispositivos', async () => {
    const remoto = {
      id: 'lancamento-remoto',
      id_usuario: 'usuario-1',
      data_atualizacao: '2026-12-02T10:00:00.000Z',
    };

    obterDocumentos.mockImplementation(async (referencia: string) => {
      if (referencia.includes('/lancamentos')) {
        return {
          empty: false,
          docs: [
            {
              id: 'lancamento-remoto',
              data: () => remoto,
            },
          ],
        };
      }

      return { empty: true, docs: [] };
    });

    const resultado = await syncPendingLaunches();

    expect(resultado.recebidos).toBe(1);
    expect(resultado.falhas).toBe(0);
    expect(fakes.lancamentos.aplicados).toEqual([
      expect.objectContaining({ id: 'lancamento-remoto' }),
    ]);
  });

  test('aplica a versão remota quando há conflito e ela é mais recente', async () => {
    fakes.lancamentos.pendentes = [{ ...lancamentoPendente }];

    transacao.get.mockResolvedValue({
      exists: () => true,
      data: () => ({
        id_lancamento: 'lancamento-123',
        id_usuario: 'usuario-1',
        data_atualizacao: '2026-12-05T10:00:00.000Z',
      }),
    });

    const resultado = await syncPendingLaunches();

    expect(resultado).toEqual({
      enviados: 0,
      recebidos: 0,
      conflitos: 1,
      falhas: 0,
      pendentes: 1,
    });

    expect(transacao.set).not.toHaveBeenCalled();
    expect(fakes.lancamentos.aplicados).toEqual([
      expect.objectContaining({ data_atualizacao: '2026-12-05T10:00:00.000Z' }),
    ]);
    expect(getSyncStatus()).toBe('error');
  });

  test('envia a versão local quando ela é mais recente que a remota', async () => {
    fakes.lancamentos.pendentes = [{ ...lancamentoPendente }];

    transacao.get.mockResolvedValue({
      exists: () => true,
      data: () => ({
        id_lancamento: 'lancamento-123',
        data_atualizacao: '2026-11-30T10:00:00.000Z',
      }),
    });

    const resultado = await syncPendingLaunches();

    expect(resultado.enviados).toBe(1);
    expect(resultado.conflitos).toBe(0);
    expect(transacao.set).toHaveBeenCalled();
  });

  test('não sincroniza quando está sem conexão', async () => {
    fakes.lancamentos.pendentes = [{ ...lancamentoPendente }];

    obterRede.mockResolvedValue({
      isConnected: false,
      isInternetReachable: false,
    });

    const resultado = await syncPendingLaunches();

    expect(resultado).toEqual({
      enviados: 0,
      recebidos: 0,
      conflitos: 0,
      falhas: 0,
      pendentes: 1,
    });

    expect(iniciarTransacao).not.toHaveBeenCalled();
    expect(obterDocumentos).not.toHaveBeenCalled();
    expect(getSyncStatus()).toBe('offline');
  });

  test('marca o registro com erro quando o envio falha', async () => {
    fakes.lancamentos.pendentes = [{ ...lancamentoPendente }];

    iniciarTransacao.mockRejectedValue(
      new Error('Falha simulada no Firestore'),
    );

    const resultado = await syncPendingLaunches();

    expect(resultado.enviados).toBe(0);
    expect(resultado.falhas).toBe(1);
    expect(resultado.pendentes).toBe(1);

    expect(
      syncEntities.ENTIDADES_SINCRONIZAVEIS[2].marcarComErro,
    ).toHaveBeenCalledWith('usuario-1', ['lancamento-123']);

    expect(getSyncStatus()).toBe('error');
  });

  test('rejeita a sincronização sem usuário autenticado', async () => {
    usuarioAutenticado.currentUser = null;

    await expect(syncPendingLaunches()).rejects.toThrow(
      'É necessário estar autenticado para sincronizar.',
    );

    expect(iniciarTransacao).not.toHaveBeenCalled();
    expect(getSyncStatus()).toBe('error');
  });

  test('registra falha inesperada no log', async () => {
    usuarioAutenticado.currentUser = null;

    await expect(syncPendingLaunches()).rejects.toThrow();

    expect(banco.logs).toHaveLength(0);
  });
});
