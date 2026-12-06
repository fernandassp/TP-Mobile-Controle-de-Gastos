import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { DEFAULT_CATEGORIES } from '../../constants/categories';
import { runDatabaseOperation } from '../../database';
import { criarBancoDeTeste, type SqliteSincrono } from '../../database/__tests__/bancoDeTeste';
import { avaliarAlertas } from '../../features/alertas/rules';
import type { Lancamento, Orcamento } from '../../types';
import { alertaRepository, type DadosAlerta } from '../alertaRepository';
import { orcamentoRepository } from '../orcamentoRepository';

jest.mock('../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('uuid', () => {
  let sequencia = 0;
  return { v4: () => `uuid-teste-${++sequencia}` };
});

function dadosAlerta(orcamentoId: string, extra: Partial<DadosAlerta> = {}): DadosAlerta {
  return {
    orcamentoId,
    nivel: 'alerta',
    dataHora: '2026-12-10T12:00:00.000Z',
    percentualAtingido: 85,
    mensagem: 'Você já usou 85% do orçamento de Alimentação em dezembro.',
    ...extra,
  };
}

describe('alertaRepository', () => {
  let sqlite: SqliteSincrono;
  let orcamento: Orcamento;

  beforeEach(async () => {
    const criado = await criarBancoDeTeste();
    sqlite = criado.sqlite;
    jest
      .mocked(runDatabaseOperation)
      .mockImplementation(<T>(operacao: (database: SQLiteDatabase) => Promise<T>) => operacao(criado.banco));

    orcamento = await orcamentoRepository.criar('usuario-1', {
      categoriaId: 'alimentacao',
      mesReferencia: '2026-12',
      valorLimite: 100,
      percentualAlerta: 80,
    });
  });

  afterEach(() => sqlite.close());

  test('cria no máximo um alerta por orçamento e nível', async () => {
    const primeiro = await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));
    const repetido = await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));
    const limite = await alertaRepository.criarSeNaoExistir(
      'usuario-1',
      dadosAlerta(orcamento.id, { nivel: 'limite', percentualAtingido: 110, dataHora: '2026-12-20T12:00:00.000Z' }),
    );

    expect(primeiro).toMatchObject({ nivel: 'alerta', lido: false });
    expect(repetido).toBeNull();
    expect(limite).toMatchObject({ nivel: 'limite' });
    expect((await alertaRepository.listar('usuario-1')).map((a) => a.nivel)).toEqual(['limite', 'alerta']);
  });

  test('não cria alerta para orçamento de outro usuário, excluído ou inexistente', async () => {
    const outro = await orcamentoRepository.criar('usuario-2', {
      categoriaId: 'lazer',
      mesReferencia: '2026-12',
      valorLimite: 50,
      percentualAlerta: 80,
    });

    expect(await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(outro.id))).toBeNull();
    expect(await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta('inexistente'))).toBeNull();

    await orcamentoRepository.excluir('usuario-1', orcamento.id);
    expect(await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id))).toBeNull();
  });

  test('esconde alertas de orçamentos excluídos e de outros usuários', async () => {
    await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));

    expect(await alertaRepository.listar('usuario-2')).toEqual([]);
    await orcamentoRepository.excluir('usuario-1', orcamento.id);
    expect(await alertaRepository.listar('usuario-1')).toEqual([]);
  });

  test('marca alertas como lidos um a um ou todos de uma vez', async () => {
    const alerta = await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));
    await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id, { nivel: 'limite' }));

    await alertaRepository.marcarComoLido('usuario-2', alerta!.id);
    expect((await alertaRepository.listar('usuario-1')).filter((a) => a.lido)).toHaveLength(0);

    await alertaRepository.marcarComoLido('usuario-1', alerta!.id);
    expect((await alertaRepository.listar('usuario-1')).find((a) => a.id === alerta!.id)?.lido).toBe(true);

    await alertaRepository.marcarTodosComoLidos('usuario-1');
    expect((await alertaRepository.listar('usuario-1')).every((a) => a.lido)).toBe(true);
  });

  test('avisa os observadores só quando algo realmente muda', async () => {
    const listener = jest.fn();
    const parar = alertaRepository.observar(listener);

    const alerta = await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));
    await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));
    await alertaRepository.marcarComoLido('usuario-1', alerta!.id);
    await alertaRepository.marcarComoLido('usuario-1', alerta!.id);
    parar();

    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('rejeita nível inválido e usuário ausente', async () => {
    await expect(
      alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id, { nivel: 'outro' as 'alerta' })),
    ).rejects.toThrow('Nível de alerta inválido');
    await expect(alertaRepository.listar(' ')).rejects.toThrow('autenticado');
  });

  test('grava os alertas calculados pela regra de negócio sem duplicar', async () => {
    const categorias = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c]));
    const gasto = (valor: number): Lancamento => ({
      id: `l-${valor}`,
      tipo: 'despesa',
      valor,
      data: '2026-12-05T12:00:00',
      descricao: 'Mercado',
      categoriaId: 'alimentacao',
    });

    for (const dados of avaliarAlertas([orcamento], [gasto(85)], categorias)) {
      await alertaRepository.criarSeNaoExistir('usuario-1', dados);
    }
    for (const dados of avaliarAlertas([orcamento], [gasto(85), gasto(5)], categorias)) {
      await alertaRepository.criarSeNaoExistir('usuario-1', dados);
    }
    for (const dados of avaliarAlertas([orcamento], [gasto(85), gasto(30)], categorias)) {
      await alertaRepository.criarSeNaoExistir('usuario-1', dados);
    }

    const alertas = await alertaRepository.listar('usuario-1');
    expect(alertas.map((a) => [a.nivel, a.percentualAtingido]).sort()).toEqual([
      ['alerta', 85],
      ['limite', 115],
    ]);
  });

  describe('contrato de sincronização', () => {
    test('lista pendentes do usuário e marca só a versão enviada', async () => {
      const alerta = await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));
      const [enviado] = await alertaRepository.listarPendentes('usuario-1');
      expect(enviado).toMatchObject({ id: alerta!.id, excluido: false });
      expect(await alertaRepository.listarPendentes('usuario-2')).toEqual([]);

      sqlite
        .prepare('UPDATE ALERTA SET data_atualizacao = ? WHERE id_alerta = ?')
        .run('2099-01-01T00:00:00.000Z', alerta!.id);
      expect(await alertaRepository.marcarSincronizados('usuario-1', [enviado])).toBe(0);

      const [atual] = await alertaRepository.listarPendentes('usuario-1');
      expect(await alertaRepository.marcarSincronizados('usuario-1', [atual])).toBe(1);
      expect(await alertaRepository.listarPendentes('usuario-1')).toEqual([]);

      await alertaRepository.marcarComoLido('usuario-1', alerta!.id);
      expect(await alertaRepository.listarPendentes('usuario-1')).toHaveLength(1);
    });

    test('marca falhas de envio só para o dono do alerta', async () => {
      const alerta = await alertaRepository.criarSeNaoExistir('usuario-1', dadosAlerta(orcamento.id));

      expect(await alertaRepository.marcarComErro('usuario-2', [alerta!.id])).toBe(0);
      expect(await alertaRepository.marcarComErro('usuario-1', [alerta!.id])).toBe(1);
    });
  });
});
