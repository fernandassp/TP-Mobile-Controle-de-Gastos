import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { DEFAULT_CATEGORIES } from '../../constants/categories';
import { runDatabaseOperation } from '../../database';
import { criarBancoDeTeste, type SqliteSincrono } from '../../database/__tests__/bancoDeTeste';
import { categoriaRepository, type DadosCategoria } from '../categoriaRepository';

jest.mock('../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('uuid', () => {
  let sequencia = 0;
  return { v4: () => `uuid-teste-${++sequencia}` };
});

const academia: DadosCategoria = { nome: '  Academia ', tipo: 'despesa', cor: '#195967', icone: 'barbell-outline' };

describe('categoriaRepository', () => {
  let sqlite: SqliteSincrono;

  beforeEach(async () => {
    const criado = await criarBancoDeTeste();
    sqlite = criado.sqlite;
    jest
      .mocked(runDatabaseOperation)
      .mockImplementation(<T>(operacao: (database: SQLiteDatabase) => Promise<T>) => operacao(criado.banco));
  });

  afterEach(() => sqlite.close());

  test('lista as categorias padrão para qualquer usuário', async () => {
    const lista = await categoriaRepository.listar('usuario-1');

    expect(lista).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(lista.every((c) => c.padrao && !c.excluido)).toBe(true);
  });

  test('cria categoria do usuário com nome normalizado e pendente de sincronização', async () => {
    const criada = await categoriaRepository.criar('usuario-1', academia);

    expect(criada).toMatchObject({ nome: 'Academia', tipo: 'despesa', padrao: false, excluido: false });
    expect(await categoriaRepository.obterPorId('usuario-1', criada.id)).toEqual(criada);

    const linha = sqlite
      .prepare('SELECT id_usuario, status_sincronizacao, data_atualizacao FROM CATEGORIA WHERE id_categoria = ?')
      .get(criada.id) as { id_usuario: string; status_sincronizacao: string; data_atualizacao: string };
    expect(linha.id_usuario).toBe('usuario-1');
    expect(linha.status_sincronizacao).toBe('pendente');
    expect(linha.data_atualizacao).toBeTruthy();
    expect(sqlite.prepare('SELECT 1 FROM USUARIO WHERE id_usuario = ?').get('usuario-1')).toBeTruthy();
  });

  test('isola as categorias personalizadas por usuário', async () => {
    const criada = await categoriaRepository.criar('usuario-1', academia);

    expect(await categoriaRepository.listar('usuario-1')).toHaveLength(DEFAULT_CATEGORIES.length + 1);
    expect(await categoriaRepository.listar('usuario-2')).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(await categoriaRepository.obterPorId('usuario-2', criada.id)).toBeNull();
    await expect(categoriaRepository.excluir('usuario-2', criada.id)).rejects.toThrow('não encontrado');
  });

  test('não permite nome repetido no mesmo tipo, sem diferenciar acentos e maiúsculas', async () => {
    await categoriaRepository.criar('usuario-1', academia);

    await expect(categoriaRepository.criar('usuario-1', { ...academia, nome: 'ACADÉMIA' })).rejects.toThrow(
      'Já existe uma categoria de despesa',
    );
    await expect(categoriaRepository.criar('usuario-1', { ...academia, nome: 'alimentacao' })).rejects.toThrow(
      'Já existe uma categoria de despesa',
    );
    await expect(
      categoriaRepository.criar('usuario-1', { ...academia, tipo: 'receita' }),
    ).resolves.toMatchObject({ tipo: 'receita' });
    await expect(categoriaRepository.criar('usuario-2', academia)).resolves.toMatchObject({ nome: 'Academia' });
  });

  test('atualiza nome, cor e ícone, mas mantém o tipo original', async () => {
    const criada = await categoriaRepository.criar('usuario-1', academia);

    const atualizada = await categoriaRepository.atualizar('usuario-1', criada.id, {
      nome: 'Crossfit',
      tipo: 'receita',
      cor: '#EC9A93',
      icone: 'heart-outline',
    });

    expect(atualizada).toMatchObject({ nome: 'Crossfit', tipo: 'despesa', cor: '#EC9A93', icone: 'heart-outline' });
    expect(await categoriaRepository.obterPorId('usuario-1', criada.id)).toEqual(atualizada);
  });

  test('não permite alterar nem excluir categorias padrão', async () => {
    await expect(categoriaRepository.atualizar('usuario-1', 'alimentacao', academia)).rejects.toThrow(
      'Categorias padrão não podem ser alteradas',
    );
    await expect(categoriaRepository.excluir('usuario-1', 'alimentacao')).rejects.toThrow(
      'Categorias padrão não podem ser excluídas',
    );
  });

  test('exclui logicamente: some das escolhas, mas continua disponível para o histórico', async () => {
    const criada = await categoriaRepository.criar('usuario-1', academia);
    await categoriaRepository.excluir('usuario-1', criada.id);

    const lista = await categoriaRepository.listar('usuario-1');
    expect(lista.find((c) => c.id === criada.id)).toMatchObject({ nome: 'Academia', excluido: true });
    await expect(categoriaRepository.atualizar('usuario-1', criada.id, academia)).rejects.toThrow('não encontrado');
    await expect(categoriaRepository.excluir('usuario-1', criada.id)).rejects.toThrow('não encontrado');
    await expect(categoriaRepository.criar('usuario-1', academia)).resolves.toMatchObject({ nome: 'Academia' });
  });

  test('rejeita dados inválidos antes de acessar o banco', async () => {
    jest.mocked(runDatabaseOperation).mockClear();

    await expect(categoriaRepository.criar('usuario-1', { ...academia, nome: '   ' })).rejects.toThrow('Informe um nome');
    await expect(categoriaRepository.criar('usuario-1', { ...academia, nome: 'x'.repeat(31) })).rejects.toThrow(
      'até 30 caracteres',
    );
    await expect(categoriaRepository.criar('  ', academia)).rejects.toThrow('autenticado');

    expect(runDatabaseOperation).not.toHaveBeenCalled();
  });

  test('avisa os observadores quando os dados mudam', async () => {
    const listener = jest.fn();
    const parar = categoriaRepository.observar(listener);

    const criada = await categoriaRepository.criar('usuario-1', academia);
    await categoriaRepository.excluir('usuario-1', criada.id);
    parar();
    await categoriaRepository.criar('usuario-1', { ...academia, nome: 'Natação' });

    expect(listener).toHaveBeenCalledTimes(2);
  });

  describe('contrato de sincronização', () => {
    test('lista como pendentes só as categorias do usuário, incluindo as excluídas', async () => {
      const ativa = await categoriaRepository.criar('usuario-1', academia);
      const excluida = await categoriaRepository.criar('usuario-1', { ...academia, nome: 'Natação' });
      await categoriaRepository.excluir('usuario-1', excluida.id);
      await categoriaRepository.criar('usuario-2', academia);

      const pendentes = await categoriaRepository.listarPendentes('usuario-1');

      expect(pendentes.map((p) => p.id).sort()).toEqual([ativa.id, excluida.id].sort());
      expect(pendentes.find((p) => p.id === excluida.id)?.excluido).toBe(true);
      expect(pendentes.every((p) => p.dataAtualizacao)).toBe(true);
    });

    test('marca como sincronizada só a versão que foi enviada', async () => {
      const criada = await categoriaRepository.criar('usuario-1', academia);
      const [enviada] = await categoriaRepository.listarPendentes('usuario-1');

      sqlite
        .prepare('UPDATE CATEGORIA SET data_atualizacao = ? WHERE id_categoria = ?')
        .run('2099-01-01T00:00:00.000Z', criada.id);
      expect(await categoriaRepository.marcarSincronizados('usuario-1', [enviada])).toBe(0);

      const [atual] = await categoriaRepository.listarPendentes('usuario-1');
      expect(await categoriaRepository.marcarSincronizados('usuario-1', [atual])).toBe(1);
      expect(await categoriaRepository.listarPendentes('usuario-1')).toEqual([]);
    });

    test('marca falhas de envio e as mantém na lista de pendentes', async () => {
      const criada = await categoriaRepository.criar('usuario-1', academia);

      expect(await categoriaRepository.marcarComErro('usuario-2', [criada.id])).toBe(0);
      expect(await categoriaRepository.marcarComErro('usuario-1', [criada.id])).toBe(1);
      expect((await categoriaRepository.listarPendentes('usuario-1')).map((p) => p.id)).toEqual([criada.id]);
    });
  });
});
