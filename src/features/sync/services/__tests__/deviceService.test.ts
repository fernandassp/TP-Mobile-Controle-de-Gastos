
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import { runDatabaseOperation } from '../../../../database';
import { ensureLocalUser } from '../../../../database/users';
import { getDeviceId } from '../deviceIdService';
import { getDeviceInfo, registerDevice } from '../deviceService';

jest.mock('../../../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('../../../../database/users', () => ({
  ensureLocalUser: jest.fn(),
}));

jest.mock('../deviceIdService', () => ({
  getDeviceId: jest.fn(),
}));

jest.mock('expo-device', () => ({
  deviceName: 'Dispositivo de teste',
  osVersion: '16.0',
}));

class BancoSqliteFake {
  dispositivos = new Map<string, {
    id_usuario: string;
    nome: string;
    plataforma: string;
    versao_so: string;
    ultima_sincronizacao: string | null;
  }>();

  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    await task();
  }

  async runAsync(sql: string, ...params: (string | number | null)[]) {
    const query = sql.replace(/\s+/g, ' ').trim().toUpperCase();

    if (query.startsWith('INSERT INTO DISPOSITIVO')) {
      const [id, userId, name, platform, osVersion] = params;

      const existente = this.dispositivos.get(String(id));

      this.dispositivos.set(String(id), {
        id_usuario: String(userId),
        nome: String(name),
        plataforma: String(platform),
        versao_so: String(osVersion),
        ultima_sincronizacao: existente?.ultima_sincronizacao ?? null,
      });

      return { changes: 1 };
    }

    throw new Error(`Consulta SQL inesperada: ${sql}`);
  }

  async getFirstAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T | null> {
    if (sql.includes('ultima_sincronizacao')) {
      const dispositivo = this.dispositivos.get(String(params[0]));

      return dispositivo
        ? { ultima_sincronizacao: dispositivo.ultima_sincronizacao } as T
        : null;
    }

    throw new Error(`Consulta SQL inesperada: ${sql}`);
  }
}

describe('deviceService', () => {
  let banco: BancoSqliteFake;

  const executarOperacao = jest.mocked(runDatabaseOperation);
  const obterId = jest.mocked(getDeviceId);
  const garantirUsuario = jest.mocked(ensureLocalUser);

  beforeEach(() => {
    jest.clearAllMocks();

    banco = new BancoSqliteFake();

    obterId.mockResolvedValue('device-123');
    garantirUsuario.mockResolvedValue(undefined);

    executarOperacao.mockImplementation(
      <T>(operacao: (database: SQLiteDatabase) => Promise<T>) =>
        operacao(banco as unknown as SQLiteDatabase),
    );
  });

  test('obtém as informações do dispositivo', async () => {
    const device = await getDeviceInfo('usuario-1');

    expect(device).toMatchObject({
      id: 'device-123',
      userId: 'usuario-1',
      name: 'Dispositivo de teste',
      osVersion: '16.0',
      lastSyncAt: null,
    });
  });

  test('registra um novo dispositivo no banco', async () => {
    const device = await registerDevice('usuario-1');

    expect(device).toMatchObject({
      id: 'device-123',
      userId: 'usuario-1',
      name: 'Dispositivo de teste',
      osVersion: '16.0',
      lastSyncAt: null,
    });

    expect(banco.dispositivos.size).toBe(1);
    expect(garantirUsuario).toHaveBeenCalled();
  });

  test('atualiza os dados de um dispositivo já cadastrado', async () => {
    banco.dispositivos.set('device-123', {
      id_usuario: 'usuario-1',
      nome: 'Nome antigo',
      plataforma: 'ios',
      versao_so: '15.0',
      ultima_sincronizacao: '2026-12-01T10:00:00.000Z',
    });

    const device = await registerDevice('usuario-1');

    expect(banco.dispositivos.size).toBe(1);
    expect(device.name).toBe('Dispositivo de teste');
    expect(device.lastSyncAt).toBe('2026-12-01T10:00:00.000Z');
  });

  test('rejeita cadastro sem usuário autenticado', async () => {
    await expect(registerDevice('  ')).rejects.toThrow(
      'É necessário estar autenticado',
    );

    expect(executarOperacao).not.toHaveBeenCalled();
    expect(obterId).not.toHaveBeenCalled();
  });
});
