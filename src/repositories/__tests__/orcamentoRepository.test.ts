import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { runDatabaseOperation } from '../../database';
import { criarBancoDeTeste, type SqliteSincrono } from '../../database/__tests__/bancoDeTeste';
import { categoriaRepository } from '../categoriaRepository';
import { orcamentoRepository, type DadosOrcamento } from '../orcamentoRepository';

jest.mock('../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('uuid', () => {
  let sequencia = 0;
  return { v4: () => `uuid-teste-${++sequencia}` };
});

const alimentacao: DadosOrcamento = {
  categoriaId: 'alimentacao',
  mesReferencia: '2026-12',
  valorLimite: 800.456,
  percentualAlerta: 80,
};

describe('orcamentoRepository', () => {
  let sqlite: SqliteSincrono;

  beforeEach(async () => {
    const criado = await criarBancoDeTeste();
    sqlite = criado.sqlite;
    jest
      .mocked(runDatabaseOperation)
      .mockImplementation(<T>(operacao: (database: SQLiteDatabase) => Promise<T>) => operacao(criado.banco));
  });

  afterEach(() => sqlite.close());

  test('cria orçamento arredondando o limite e lista por mês', async () => {
    const criado = await orcamentoRepository.criar('usuario-1', alimentacao);

    expect(criado).toMatchObject({ valorLimite: 800.46, percentualAlerta: 80, excluido: false });
    expect(await orcamentoRepository.listar('usuario-1', '2026-12')).toEqual([criado]);
    expect(await orcamentoRepository.listar('usuario-1', '2026-11')).toEqual([]);
    expect(await orcamentoRepository.listar('usuario-1')).toEqual([criado]);
    expect(await orcamentoRepository.obterPorId('usuario-1', criado.id)).toEqual(criado);
  });

  test('isola os orçamentos por usuário', async () => {
    const criado = await orcamentoRepository.criar('usuario-1', alimentacao);
    await orcamentoRepository.criar('usuario-2', alimentacao);

    expect(await orcamentoRepository.listar('usuario-1')).toHaveLength(1);
    expect(await orcamentoRepository.obterPorId('usuario-2', criado.id)).toBeNull();
    await expect(orcamentoRepository.excluir('usuario-2', criado.id)).rejects.toThrow('não encontrado');
  });

  test('permite só um orçamento por categoria e mês', async () => {
    await orcamentoRepository.criar('usuario-1', alimentacao);

    await expect(orcamentoRepository.criar('usuario-1', { ...alimentacao, valorLimite: 100 })).rejects.toThrow(
      'já tem orçamento neste mês',
    );
    await expect(
      orcamentoRepository.criar('usuario-1', { ...alimentacao, mesReferencia: '2027-01' }),
    ).resolves.toMatchObject({ mesReferencia: '2027-01' });
  });

  test('permite criar de novo depois de excluir o orçamento do mês', async () => {
    const criado = await orcamentoRepository.criar('usuario-1', alimentacao);
    await orcamentoRepository.excluir('usuario-1', criado.id);

    expect(await orcamentoRepository.listar('usuario-1', '2026-12')).toEqual([]);
    const novo = await orcamentoRepository.criar('usuario-1', alimentacao);
    expect(await orcamentoRepository.listar('usuario-1', '2026-12')).toEqual([novo]);
  });

  test('aceita só categorias de despesa disponíveis para o usuário', async () => {
    const deOutroUsuario = await categoriaRepository.criar('usuario-2', {
      nome: 'Academia',
      tipo: 'despesa',
      cor: '#195967',
      icone: 'barbell-outline',
    });
    const excluida = await categoriaRepository.criar('usuario-1', {
      nome: 'Academia',
      tipo: 'despesa',
      cor: '#195967',
      icone: 'barbell-outline',
    });
    await categoriaRepository.excluir('usuario-1', excluida.id);

    await expect(orcamentoRepository.criar('usuario-1', { ...alimentacao, categoriaId: 'salario' })).rejects.toThrow(
      'só para categorias de despesa',
    );
    await expect(
      orcamentoRepository.criar('usuario-1', { ...alimentacao, categoriaId: deOutroUsuario.id }),
    ).rejects.toThrow('não está disponível');
    await expect(
      orcamentoRepository.criar('usuario-1', { ...alimentacao, categoriaId: excluida.id }),
    ).rejects.toThrow('não está disponível');
    await expect(
      orcamentoRepository.criar('usuario-1', { ...alimentacao, categoriaId: 'inexistente' }),
    ).rejects.toThrow('não está disponível');
  });

  test('rejeita limite, percentual e mês inválidos antes de acessar o banco', async () => {
    jest.mocked(runDatabaseOperation).mockClear();

    await expect(orcamentoRepository.criar('usuario-1', { ...alimentacao, valorLimite: 0 })).rejects.toThrow(
      'limite maior que zero',
    );
    await expect(orcamentoRepository.criar('usuario-1', { ...alimentacao, percentualAlerta: 75 })).rejects.toThrow(
      'Percentual de alerta inválido',
    );
    await expect(orcamentoRepository.criar('usuario-1', { ...alimentacao, mesReferencia: '2026-13' })).rejects.toThrow(
      'Mês de referência inválido',
    );
    await expect(orcamentoRepository.criar('', alimentacao)).rejects.toThrow('autenticado');

    expect(runDatabaseOperation).not.toHaveBeenCalled();
  });

  test('atualiza limite, percentual e categoria respeitando a regra do mês', async () => {
    const alimentacaoDez = await orcamentoRepository.criar('usuario-1', alimentacao);
    await orcamentoRepository.criar('usuario-1', { ...alimentacao, categoriaId: 'lazer' });

    const atualizado = await orcamentoRepository.atualizar('usuario-1', alimentacaoDez.id, {
      ...alimentacao,
      valorLimite: 950,
      percentualAlerta: 90,
    });
    expect(atualizado).toMatchObject({ valorLimite: 950, percentualAlerta: 90 });
    expect(await orcamentoRepository.obterPorId('usuario-1', alimentacaoDez.id)).toEqual(atualizado);

    await expect(
      orcamentoRepository.atualizar('usuario-1', alimentacaoDez.id, { ...alimentacao, categoriaId: 'lazer' }),
    ).rejects.toThrow('já tem orçamento neste mês');
    await expect(orcamentoRepository.atualizar('usuario-1', 'inexistente', alimentacao)).rejects.toThrow(
      'não encontrado',
    );
  });

  test('avisa os observadores quando os dados mudam', async () => {
    const listener = jest.fn();
    const parar = orcamentoRepository.observar(listener);

    const criado = await orcamentoRepository.criar('usuario-1', alimentacao);
    await orcamentoRepository.atualizar('usuario-1', criado.id, { ...alimentacao, valorLimite: 500 });
    await orcamentoRepository.excluir('usuario-1', criado.id);
    parar();

    expect(listener).toHaveBeenCalledTimes(3);
  });

  describe('contrato de sincronização', () => {
    test('lista pendentes do usuário, inclusive excluídos, e marca só a versão enviada', async () => {
      const criado = await orcamentoRepository.criar('usuario-1', alimentacao);
      await orcamentoRepository.criar('usuario-2', alimentacao);

      const [enviado] = await orcamentoRepository.listarPendentes('usuario-1');
      expect(enviado).toMatchObject({ id: criado.id, excluido: false });

      await orcamentoRepository.excluir('usuario-1', criado.id);
      sqlite
        .prepare('UPDATE ORCAMENTO SET data_atualizacao = ? WHERE id_orcamento = ?')
        .run('2099-01-01T00:00:00.000Z', criado.id);
      expect(await orcamentoRepository.marcarSincronizados('usuario-1', [enviado])).toBe(0);

      const [exclusao] = await orcamentoRepository.listarPendentes('usuario-1');
      expect(exclusao).toMatchObject({ id: criado.id, excluido: true });
      expect(await orcamentoRepository.marcarSincronizados('usuario-1', [exclusao])).toBe(1);
      expect(await orcamentoRepository.listarPendentes('usuario-1')).toEqual([]);
    });

    test('marca falhas de envio só para o dono do orçamento', async () => {
      const criado = await orcamentoRepository.criar('usuario-1', alimentacao);

      expect(await orcamentoRepository.marcarComErro('usuario-2', [criado.id])).toBe(0);
      expect(await orcamentoRepository.marcarComErro('usuario-1', [criado.id])).toBe(1);
      expect(await orcamentoRepository.listarPendentes('usuario-1')).toHaveLength(1);
    });
  });
});
