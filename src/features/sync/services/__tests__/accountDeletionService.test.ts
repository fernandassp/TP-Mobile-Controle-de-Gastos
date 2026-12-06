
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  startAfter,
  writeBatch,
} from 'firebase/firestore';

import { auth } from '../../../../config/firebase';
import { runDatabaseOperation } from '../../../../database';
import {
  criarBancoDeTeste,
  type SqliteSincrono,
} from '../../../../database/__tests__/bancoDeTeste';
import {
  deleteAccountAndData,
  deleteLocalUserDataComBanco,
  deleteRemoteUserData,
} from '../accountDeletionService';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { removeItem: jest.fn() },
}));

jest.mock('firebase/auth', () => ({
  deleteUser: jest.fn(),
  EmailAuthProvider: { credential: jest.fn(() => 'credencial-fake') },
  reauthenticateWithCredential: jest.fn(),
}));

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(),
  deleteDoc: jest.fn(),
  doc: jest.fn(),
  getDocs: jest.fn(),
  limit: jest.fn(),
  query: jest.fn(),
  startAfter: jest.fn(),
  writeBatch: jest.fn(),
}));

jest.mock('../../../../config/firebase', () => ({
  auth: { currentUser: { uid: 'usuario-1' } },
  db: {},
}));

jest.mock('../../../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

const removerItem = AsyncStorage.removeItem as unknown as jest.Mock<
  (...args: any[]) => any
>;
const excluirUsuario = deleteUser as unknown as jest.Mock<
  (...args: any[]) => any
>;
const obterDocumentos = getDocs as unknown as jest.Mock<
  (...args: any[]) => any
>;
const excluirDocumento = deleteDoc as unknown as jest.Mock<
  (...args: any[]) => any
>;
const obterColecao = collection as unknown as jest.Mock<
  (...args: any[]) => any
>;
const obterDocumento = doc as unknown as jest.Mock<
  (...args: any[]) => any
>;
const criarLote = writeBatch as unknown as jest.Mock<
  (...args: any[]) => any
>;
const reautenticar = reauthenticateWithCredential as unknown as jest.Mock<
  (...args: any[]) => any
>;
const criarCredencial = EmailAuthProvider.credential as unknown as jest.Mock<
  (...args: any[]) => any
>;
const montarConsulta = query as unknown as jest.Mock<
  (...args: any[]) => any
>;
const limitar = limit as unknown as jest.Mock<(...args: any[]) => any>;
const comecarDepois = startAfter as unknown as jest.Mock<
  (...args: any[]) => any
>;

type DocumentoFalso = { ref: string };

function configurarLote(): { delete: jest.Mock; commit: jest.Mock } {
  const lote = { delete: jest.fn(), commit: jest.fn() };

  criarLote.mockReturnValue(lote);

  return lote;
}

describe('accountDeletionService', () => {
  let sqlite: SqliteSincrono;
  let banco: SQLiteDatabase;

  const usuarioAutenticado = auth as unknown as {
    currentUser: { uid: string; email: string | null } | null;
  };

  async function inserirDadosUsuario(id: string, sufixo: string): Promise<void> {
    await banco.runAsync(
      'INSERT INTO USUARIO (id_usuario) VALUES (?)',
      id,
    );
    await banco.runAsync(
      `INSERT INTO CATEGORIA
        (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, excluido,
         data_atualizacao, status_sincronizacao)
       VALUES (?, ?, ?, 'despesa', '#000000', 'barbell-outline', 0, 0,
         '2026-01-01T00:00:00.000Z', 'sincronizado')`,
      `categoria-${sufixo}`,
      id,
      `Categoria ${sufixo}`,
    );
    await banco.runAsync(
      `INSERT INTO LANCAMENTO
        (id_lancamento, id_usuario, id_categoria, tipo, valor, data, descricao,
         data_criacao, data_atualizacao, excluido, status_sincronizacao)
       VALUES (?, ?, ?, 'despesa', 10, '2026-01-02T00:00:00.000Z', 'Compra',
         '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z', 0,
         'sincronizado')`,
      `lancamento-${sufixo}`,
      id,
      `categoria-${sufixo}`,
    );
    await banco.runAsync(
      `INSERT INTO ORCAMENTO
        (id_orcamento, id_usuario, id_categoria, mes_referencia, valor_limite,
         percentual_alerta, data_atualizacao, excluido, status_sincronizacao)
       VALUES (?, ?, ?, '2026-01', 100, 80, '2026-01-01T00:00:00.000Z', 0,
         'sincronizado')`,
      `orcamento-${sufixo}`,
      id,
      `categoria-${sufixo}`,
    );
    await banco.runAsync(
      `INSERT INTO ALERTA
        (id_alerta, id_orcamento, nivel, data_hora, percentual_atingido,
         mensagem, lido, data_atualizacao, status_sincronizacao)
       VALUES (?, ?, 'alerta', '2026-01-05T00:00:00.000Z', 80, 'Alerta', 0,
         '2026-01-05T00:00:00.000Z', 'sincronizado')`,
      `alerta-${sufixo}`,
      `orcamento-${sufixo}`,
    );
    await banco.runAsync(
      `INSERT INTO DISPOSITIVO
        (id_dispositivo, id_usuario, nome, plataforma, versao_so,
         ultima_sincronizacao)
       VALUES (?, ?, 'Aparelho', 'android', '14', '2026-01-05T00:00:00.000Z')`,
      `dispositivo-${sufixo}`,
      id,
    );
    await banco.runAsync(
      `INSERT INTO LOG_SINCRONIZACAO
        (id_log, id_dispositivo, data_hora, status, qtd_registros)
       VALUES (?, ?, '2026-01-05T00:00:00.000Z', 'sucesso', 1)`,
      `log-${sufixo}`,
      `dispositivo-${sufixo}`,
    );
  }

  function contar(tabela: string, coluna?: string, valor?: string): number {
    const resultado = coluna
      ? sqlite
          .prepare(`SELECT COUNT(*) AS total FROM ${tabela} WHERE ${coluna} = ?`)
          .get(valor ?? null) as { total: number }
      : sqlite
          .prepare(`SELECT COUNT(*) AS total FROM ${tabela}`)
          .get() as { total: number };

    return resultado.total;
  }

  beforeEach(async () => {
    jest.clearAllMocks();

    const criado = await criarBancoDeTeste();
    sqlite = criado.sqlite;
    banco = criado.banco;

    usuarioAutenticado.currentUser = {
      uid: 'usuario-1',
      email: 'usuario@teste.com',
    };

    jest
      .mocked(runDatabaseOperation)
      .mockImplementation(
        <T>(operacao: (database: SQLiteDatabase) => Promise<T>) =>
          operacao(criado.banco),
      );

    obterColecao.mockImplementation((...args: unknown[]) => args.join('/'));
    obterDocumento.mockImplementation((...args: unknown[]) => args.join('/'));
    montarConsulta.mockImplementation((...args: unknown[]) => args.join('|'));
    limitar.mockReturnValue('limit');
    comecarDepois.mockReturnValue('startAfter');
    obterDocumentos.mockResolvedValue({ empty: true, docs: [] });
    excluirDocumento.mockResolvedValue(undefined);
    excluirUsuario.mockResolvedValue(undefined);
    removerItem.mockResolvedValue(undefined);
    criarCredencial.mockReturnValue('credencial-fake');
    reautenticar.mockResolvedValue(undefined);
    configurarLote();
  });

  afterEach(() => sqlite.close());

  test('exclui todos os dados locais do usuário e preserva os demais', async () => {
    await inserirDadosUsuario('usuario-1', 'um');
    await inserirDadosUsuario('usuario-2', 'dois');

    await deleteLocalUserDataComBanco(banco, 'usuario-1');

    expect(contar('USUARIO', 'id_usuario', 'usuario-1')).toBe(0);
    expect(contar('LANCAMENTO', 'id_usuario', 'usuario-1')).toBe(0);
    expect(contar('ORCAMENTO', 'id_usuario', 'usuario-1')).toBe(0);
    expect(contar('CATEGORIA', 'id_usuario', 'usuario-1')).toBe(0);
    expect(contar('DISPOSITIVO', 'id_usuario', 'usuario-1')).toBe(0);
    expect(contar('ALERTA')).toBe(1);
    expect(contar('LOG_SINCRONIZACAO')).toBe(1);

    // Dados de outro usuário permanecem intactos.
    expect(contar('USUARIO', 'id_usuario', 'usuario-2')).toBe(1);
    expect(contar('LANCAMENTO', 'id_usuario', 'usuario-2')).toBe(1);
    expect(contar('CATEGORIA', 'id_usuario', 'usuario-2')).toBe(1);

    // Categorias padrão compartilhadas continuam disponíveis.
    expect(
      contar('CATEGORIA', 'id_categoria', 'alimentacao'),
    ).toBe(1);
  });

  test('exclui as coleções remotas em páginas e o documento do usuário', async () => {
    const documentos: DocumentoFalso[] = [
      { ref: 'ref-1' },
      { ref: 'ref-2' },
    ];

    obterDocumentos.mockImplementation(async (referencia: string) => {
      const consulta = String(referencia);

      if (
        consulta.includes('/lancamentos') &&
        !consulta.includes('startAfter')
      ) {
        return { empty: false, docs: documentos };
      }

      return { empty: true, docs: [] };
    });

    const lote = configurarLote();

    await deleteRemoteUserData('usuario-1');

    expect(lote.delete).toHaveBeenCalledTimes(2);
    expect(lote.delete).toHaveBeenCalledWith('ref-1');
    expect(lote.delete).toHaveBeenCalledWith('ref-2');
    expect(lote.commit).toHaveBeenCalledTimes(1);
    expect(comecarDepois).toHaveBeenCalledTimes(1);
    expect(limitar).toHaveBeenCalled();
    expect(obterDocumentos).toHaveBeenCalledTimes(5);
    expect(excluirDocumento).toHaveBeenCalledWith(
      expect.stringContaining('users/usuario-1'),
    );
  });

  test('traduz erros de permissão na exclusão remota', async () => {
    obterDocumentos.mockRejectedValue({ code: 'permission-denied' });

    await expect(deleteRemoteUserData('usuario-1')).rejects.toThrow(
      'Não foi possível excluir os dados no servidor.',
    );
  });

  test('exige usuário autenticado para excluir os dados', async () => {
    await expect(deleteRemoteUserData('   ')).rejects.toThrow(
      'É necessário estar autenticado',
    );

    usuarioAutenticado.currentUser = null;

    await expect(
      deleteAccountAndData('usuario-1', 'senha'),
    ).rejects.toThrow(
      'É necessário estar autenticado para excluir a conta.',
    );
  });

  test('não apaga nada quando a senha atual está incorreta', async () => {
    await inserirDadosUsuario('usuario-1', 'um');

    reautenticar.mockRejectedValue({ code: 'auth/wrong-password' });

    await expect(
      deleteAccountAndData('usuario-1', 'senha-errada'),
    ).rejects.toThrow('Senha atual incorreta.');

    expect(contar('USUARIO', 'id_usuario', 'usuario-1')).toBe(1);
    expect(contar('LANCAMENTO', 'id_usuario', 'usuario-1')).toBe(1);
    expect(obterDocumentos).not.toHaveBeenCalled();
    expect(removerItem).not.toHaveBeenCalled();
    expect(excluirUsuario).not.toHaveBeenCalled();
  });

  test('executa o fluxo completo da LGPD', async () => {
    await inserirDadosUsuario('usuario-1', 'um');

    await deleteAccountAndData('usuario-1', 'senha-atual');

    expect(reautenticar).toHaveBeenCalledWith(
      expect.anything(),
      'credencial-fake',
    );
    expect(reautenticar.mock.invocationCallOrder[0]).toBeLessThan(
      obterDocumentos.mock.invocationCallOrder[0],
    );
    expect(contar('USUARIO', 'id_usuario', 'usuario-1')).toBe(0);
    expect(contar('LANCAMENTO', 'id_usuario', 'usuario-1')).toBe(0);
    expect(removerItem).toHaveBeenCalledWith('@onboarding_usuario-1');
    expect(excluirUsuario).toHaveBeenCalledTimes(1);
    expect(excluirDocumento).toHaveBeenCalledWith(
      expect.stringContaining('users/usuario-1'),
    );
  });

  test('orienta novo login quando o Firebase exige autenticação recente', async () => {
    excluirUsuario.mockRejectedValue({ code: 'auth/requires-recent-login' });

    await expect(
      deleteAccountAndData('usuario-1', 'senha-atual'),
    ).rejects.toThrow(
      'Por segurança, entre novamente na conta e repita a exclusão.',
    );
  });
});
