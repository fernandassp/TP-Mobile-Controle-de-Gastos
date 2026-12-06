
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import { runDatabaseOperation } from '../../../../database';
import {
  criarBancoDeTeste,
  type SqliteSincrono,
} from '../../../../database/__tests__/bancoDeTeste';
import {
  contarPendentes,
  ENTIDADES_SINCRONIZAVEIS,
  remotoMaisRecente,
  timestamp,
  type EntidadeSincronizavel,
} from '../syncEntities';

jest.mock('../../../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('uuid', () => {
  let sequencia = 0;
  return { v4: () => `uuid-teste-${++sequencia}` };
});

function entidade(chave: string): EntidadeSincronizavel {
  const encontrada = ENTIDADES_SINCRONIZAVEIS.find(
    (item) => item.chave === chave,
  );

  if (!encontrada) {
    throw new Error(`Entidade ${chave} não encontrada.`);
  }

  return encontrada;
}

const lancamentos = () => entidade('lancamentos');

describe('syncEntities', () => {
  let sqlite: SqliteSincrono;
  let banco: SQLiteDatabase;

  async function inserirUsuario(id = 'usuario-1'): Promise<void> {
    await banco.runAsync(
      'INSERT OR IGNORE INTO USUARIO (id_usuario) VALUES (?)',
      id,
    );
  }

  async function inserirLancamento(dados: {
    id: string;
    descricao: string;
    valor: number;
    dataAtualizacao: string;
    status?: 'pendente' | 'sincronizado' | 'erro';
  }): Promise<void> {
    await banco.runAsync(
      `INSERT INTO LANCAMENTO
        (id_lancamento, id_usuario, id_categoria, tipo, valor, data, descricao,
         data_criacao, data_atualizacao, excluido, status_sincronizacao)
       VALUES (?, 'usuario-1', 'alimentacao', 'despesa', ?, ?, ?,
         ?, ?, 0, ?)`,
      dados.id,
      dados.valor,
      '2026-01-15T12:00:00.000Z',
      dados.descricao,
      dados.dataAtualizacao,
      dados.dataAtualizacao,
      dados.status ?? 'pendente',
    );
  }

  function lancamentoRemoto(overrides: Record<string, unknown> = {}) {
    return {
      id_lancamento: 'lancamento-remoto',
      id_usuario: 'usuario-1',
      id_categoria: 'alimentacao',
      tipo: 'despesa',
      valor: 35,
      data: '2026-01-20T12:00:00.000Z',
      descricao: 'Compra remota',
      data_criacao: '2026-01-20T12:00:00.000Z',
      data_atualizacao: '2026-02-01T12:00:00.000Z',
      excluido: 0,
      ...overrides,
    };
  }

  beforeEach(async () => {
    const criado = await criarBancoDeTeste();
    sqlite = criado.sqlite;
    banco = criado.banco;

    jest
      .mocked(runDatabaseOperation)
      .mockImplementation(
        <T>(operacao: (database: SQLiteDatabase) => Promise<T>) =>
          operacao(criado.banco),
      );
  });

  afterEach(() => sqlite.close());

  test('converte datas, timestamps e entradas inválidas em milissegundos', () => {
    expect(timestamp('2026-01-01T00:00:00.000Z')).toBe(
      Date.parse('2026-01-01T00:00:00.000Z'),
    );
    expect(timestamp(new Date('2026-01-02T00:00:00.000Z'))).toBe(
      Date.parse('2026-01-02T00:00:00.000Z'),
    );
    expect(timestamp({ seconds: 10, nanoseconds: 500000000 })).toBe(10500);
    expect(timestamp({ toDate: () => new Date('2026-01-03T00:00:00.000Z') })).toBe(
      Date.parse('2026-01-03T00:00:00.000Z'),
    );
    // datetime('now') do SQLite vem sem fuso e deve ser lido como UTC.
    expect(timestamp('2026-01-04 00:00:00')).toBe(Date.UTC(2026, 0, 4));
    expect(timestamp('2026-01-04 00:00:00.250')).toBe(
      Date.UTC(2026, 0, 4, 0, 0, 0, 250),
    );
    expect(timestamp('data-invalida')).toBe(0);
    expect(timestamp(undefined)).toBe(0);
  });

  test('considera remoto mais recente somente quando a data é posterior', () => {
    expect(
      remotoMaisRecente(
        '2026-02-01T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z',
      ),
    ).toBe(true);
    expect(
      remotoMaisRecente(
        '2025-12-01T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z',
      ),
    ).toBe(false);
    expect(
      remotoMaisRecente('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
    ).toBe(false);
    // Datas no formato do SQLite são comparadas corretamente com ISO.
    expect(
      remotoMaisRecente('2026-01-01 00:00:00', '2026-01-01T00:10:00.000Z'),
    ).toBe(false);
    expect(
      remotoMaisRecente('2026-01-01 00:10:00', '2026-01-01T00:00:00.000Z'),
    ).toBe(true);
    expect(remotoMaisRecente(null, '2026-01-01T00:00:00.000Z')).toBe(false);
  });

  test('lista lançamentos pendentes com o formato esperado pelo serviço', async () => {
    await inserirUsuario();
    await inserirLancamento({
      id: 'local-1',
      descricao: 'Local',
      valor: 10,
      dataAtualizacao: '2026-01-10T00:00:00.000Z',
    });
    await inserirLancamento({
      id: 'local-2',
      descricao: 'Já sincronizado',
      valor: 20,
      dataAtualizacao: '2026-01-11T00:00:00.000Z',
      status: 'sincronizado',
    });

    const pendentes = await lancamentos().listarPendentes('usuario-1');

    expect(pendentes).toHaveLength(1);
    expect(pendentes[0]).toMatchObject({
      id: 'local-1',
      excluido: false,
      dataAtualizacao: '2026-01-10T00:00:00.000Z',
    });
    expect(pendentes[0].dados).toMatchObject({
      id_lancamento: 'local-1',
      descricao: 'Local',
    });
  });

  test('monta o documento remoto em snake_case', async () => {
    await inserirUsuario();

    const remoto = lancamentos().paraRemoto('usuario-1', {
      id: 'local-1',
      excluido: false,
      dataAtualizacao: '2026-01-10T00:00:00.000Z',
      dados: {
        id_lancamento: 'local-1',
        id_usuario: 'usuario-1',
        id_categoria: 'alimentacao',
        tipo: 'despesa',
        valor: 10,
        data: '2026-01-10T00:00:00.000Z',
        descricao: 'Local',
        data_criacao: '2026-01-10T00:00:00.000Z',
        data_atualizacao: '2026-01-10T00:00:00.000Z',
        excluido: 0,
      },
    });

    expect(remoto).toEqual({
      id_lancamento: 'local-1',
      id_usuario: 'usuario-1',
      id_categoria: 'alimentacao',
      tipo: 'despesa',
      valor: 10,
      data: '2026-01-10T00:00:00.000Z',
      descricao: 'Local',
      data_criacao: '2026-01-10T00:00:00.000Z',
      data_atualizacao: '2026-01-10T00:00:00.000Z',
      excluido: 0,
    });
  });

  test('aplica o remoto mais recente e ignora versões antigas', async () => {
    await inserirUsuario();
    await inserirLancamento({
      id: 'lancamento-remoto',
      descricao: 'Versão local antiga',
      valor: 15,
      dataAtualizacao: '2026-01-01T00:00:00.000Z',
    });

    const resultado = await lancamentos().aplicarRemotos('usuario-1', [
      lancamentoRemoto(),
    ]);

    expect(resultado).toEqual({ aplicados: 1, falhas: 0 });

    const linha = sqlite
      .prepare(
        'SELECT descricao, valor, status_sincronizacao, data_atualizacao FROM LANCAMENTO WHERE id_lancamento = ?',
      )
      .get('lancamento-remoto') as {
      descricao: string;
      valor: number;
      status_sincronizacao: string;
      data_atualizacao: string;
    };

    expect(linha).toMatchObject({
      descricao: 'Compra remota',
      valor: 35,
      status_sincronizacao: 'sincronizado',
      data_atualizacao: '2026-02-01T12:00:00.000Z',
    });

    // A versão antiga não sobrescreve a nova.
    const antigo = await lancamentos().aplicarRemotos('usuario-1', [
      lancamentoRemoto({
        descricao: 'Versão ainda mais antiga',
        data_atualizacao: '2025-12-01T00:00:00.000Z',
      }),
    ]);

    expect(antigo).toEqual({ aplicados: 0, falhas: 0 });

    const atual = sqlite
      .prepare(
        'SELECT descricao FROM LANCAMENTO WHERE id_lancamento = ?',
      )
      .get('lancamento-remoto') as { descricao: string };

    expect(atual.descricao).toBe('Compra remota');
  });

  test('preserva alteração local mais recente até o envio', async () => {
    await inserirUsuario();
    await inserirLancamento({
      id: 'lancamento-remoto',
      descricao: 'Alteração local recente',
      valor: 99,
      dataAtualizacao: '2026-03-01T00:00:00.000Z',
    });

    const resultado = await lancamentos().aplicarRemotos('usuario-1', [
      lancamentoRemoto({
        descricao: 'Remoto intermediário',
        data_atualizacao: '2026-02-01T12:00:00.000Z',
      }),
    ]);

    expect(resultado).toEqual({ aplicados: 0, falhas: 0 });

    const linha = sqlite
      .prepare(
        'SELECT descricao, status_sincronizacao FROM LANCAMENTO WHERE id_lancamento = ?',
      )
      .get('lancamento-remoto') as {
      descricao: string;
      status_sincronizacao: string;
    };

    expect(linha).toEqual({
      descricao: 'Alteração local recente',
      status_sincronizacao: 'pendente',
    });
  });

  test('marca como sincronizado somente a versão que foi enviada', async () => {
    await inserirUsuario();
    await inserirLancamento({
      id: 'local-1',
      descricao: 'Local',
      valor: 10,
      dataAtualizacao: '2026-01-10T00:00:00.000Z',
    });

    const semAlteracao = await lancamentos().marcarSincronizados(
      'usuario-1',
      [{ id: 'local-1', dataAtualizacao: '2025-01-01T00:00:00.000Z' }],
    );

    expect(semAlteracao).toBe(0);

    const marcados = await lancamentos().marcarSincronizados('usuario-1', [
      { id: 'local-1', dataAtualizacao: '2026-01-10T00:00:00.000Z' },
    ]);

    expect(marcados).toBe(1);

    const linha = sqlite
      .prepare(
        'SELECT status_sincronizacao FROM LANCAMENTO WHERE id_lancamento = ?',
      )
      .get('local-1') as { status_sincronizacao: string };

    expect(linha.status_sincronizacao).toBe('sincronizado');
  });

  test('marca registros com erro sem alterar os já sincronizados', async () => {
    await inserirUsuario();
    await inserirLancamento({
      id: 'local-1',
      descricao: 'Local',
      valor: 10,
      dataAtualizacao: '2026-01-10T00:00:00.000Z',
    });

    const alterados = await lancamentos().marcarComErro('usuario-1', [
      'local-1',
      'inexistente',
    ]);

    expect(alterados).toBe(1);

    const linha = sqlite
      .prepare(
        'SELECT status_sincronizacao FROM LANCAMENTO WHERE id_lancamento = ?',
      )
      .get('local-1') as { status_sincronizacao: string };

    expect(linha.status_sincronizacao).toBe('erro');
  });

  test('conta pendências de todas as entidades do usuário', async () => {
    await inserirUsuario();
    await inserirLancamento({
      id: 'local-1',
      descricao: 'Local',
      valor: 10,
      dataAtualizacao: '2026-01-10T00:00:00.000Z',
    });

    await banco.runAsync(
      `INSERT INTO CATEGORIA
        (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, excluido,
         data_atualizacao, status_sincronizacao)
       VALUES ('categoria-1', 'usuario-1', 'Academia', 'despesa', '#000000',
         'barbell-outline', 0, 0, '2026-01-10T00:00:00.000Z', 'pendente')`,
    );

    expect(await contarPendentes('usuario-1')).toBe(2);
    expect(await contarPendentes('usuario-2')).toBe(0);
  });
});
