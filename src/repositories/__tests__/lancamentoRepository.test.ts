import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { DadosLancamento } from '../lancamentoRepository';
import { lancamentoRepository } from '../lancamentoRepository';
import { runDatabaseOperation } from '../../database';
import { DEFAULT_CATEGORIES } from '../../constants/categories';
import type { TipoLancamento } from '../../types';

jest.mock('../../database', () => ({
  runDatabaseOperation: jest.fn(),
}));

jest.mock('uuid', () => {
  let sequence = 0;
  return { v4: () => `test-uuid-${++sequence}` };
});

interface CategoriaArmazenada {
  idUsuario: string | null;
  tipo: TipoLancamento;
  excluido: number;
}

interface LancamentoArmazenado {
  id: string;
  idUsuario: string;
  idCategoria: string;
  tipo: TipoLancamento;
  valor: number;
  data: string;
  descricao: string;
  excluido: number;
}

type ParametroSql = string | number | null;

class BancoSqliteFake {
  readonly usuarios = new Set<string>();
  readonly categorias = new Map<string, CategoriaArmazenada>(
    DEFAULT_CATEGORIES.map((c) => [c.id, { idUsuario: null, tipo: c.tipo, excluido: 0 }]),
  );
  readonly lancamentos = new Map<string, LancamentoArmazenado>();

  async withTransactionAsync(task: () => Promise<void>): Promise<void> {
    const usuariosAntes = new Set(this.usuarios);
    const categoriasAntes = new Map(this.categorias);
    const lancamentosAntes = new Map(
      [...this.lancamentos].map(([id, row]) => [id, { ...row }]),
    );

    try {
      await task();
    } catch (error) {
      this.usuarios.clear();
      usuariosAntes.forEach((id) => this.usuarios.add(id));
      this.categorias.clear();
      categoriasAntes.forEach((categoria, id) => this.categorias.set(id, categoria));
      this.lancamentos.clear();
      lancamentosAntes.forEach((lancamento, id) => this.lancamentos.set(id, lancamento));
      throw error;
    }
  }

  async runAsync(sql: string, ...params: ParametroSql[]): Promise<{ changes: number }> {
    const query = sql.replace(/\s+/g, ' ').trim().toUpperCase();

    if (query.startsWith('INSERT OR IGNORE INTO USUARIO')) {
      this.usuarios.add(String(params[0]));
      return { changes: 1 };
    }

    if (query.startsWith('INSERT OR IGNORE INTO CATEGORIA')) {
      const id = String(params[0]);
      if (!this.categorias.has(id)) {
        this.categorias.set(id, {
          idUsuario: params[1] === null ? null : String(params[1]),
          tipo: params[3] as TipoLancamento,
          excluido: 0,
        });
      }
      return { changes: 1 };
    }

    if (query.startsWith('INSERT INTO LANCAMENTO')) {
      const [id, idUsuario, idCategoria, tipo, valor, data, descricao] = params;
      this.lancamentos.set(String(id), {
        id: String(id),
        idUsuario: String(idUsuario),
        idCategoria: String(idCategoria),
        tipo: tipo as TipoLancamento,
        valor: Number(valor),
        data: String(data),
        descricao: String(descricao),
        excluido: 0,
      });
      return { changes: 1 };
    }

    if (query.startsWith('UPDATE LANCAMENTO SET ID_CATEGORIA')) {
      const [idCategoria, tipo, valor, data, descricao, , idUsuario, id] = params;
      const lancamento = this.lancamentos.get(String(id));
      if (!lancamento || lancamento.idUsuario !== idUsuario || lancamento.excluido) {
        return { changes: 0 };
      }
      this.lancamentos.set(String(id), {
        ...lancamento,
        idCategoria: String(idCategoria),
        tipo: tipo as TipoLancamento,
        valor: Number(valor),
        data: String(data),
        descricao: String(descricao),
      });
      return { changes: 1 };
    }

    if (query.startsWith('UPDATE LANCAMENTO SET EXCLUIDO = 1')) {
      const [, idUsuario, id] = params;
      const lancamento = this.lancamentos.get(String(id));
      if (!lancamento || lancamento.idUsuario !== idUsuario || lancamento.excluido) {
        return { changes: 0 };
      }
      this.lancamentos.set(String(id), { ...lancamento, excluido: 1 });
      return { changes: 1 };
    }

    throw new Error(`Consulta SQL inesperada no teste: ${sql}`);
  }

  async getFirstAsync<T>(sql: string, ...params: ParametroSql[]): Promise<T | null> {
    const query = sql.replace(/\s+/g, ' ').trim().toUpperCase();

    if (query.includes('FROM CATEGORIA')) {
      const [id, idUsuario, tipo] = params;
      const categoria = this.categorias.get(String(id));
      if (
        !categoria ||
        (categoria.idUsuario !== null && categoria.idUsuario !== idUsuario) ||
        categoria.tipo !== tipo ||
        categoria.excluido
      ) {
        return null;
      }
      return {
        id_usuario: categoria.idUsuario,
        tipo: categoria.tipo,
        excluido: categoria.excluido,
      } as T;
    }

    if (query.includes('FROM LANCAMENTO')) {
      const [idUsuario, id] = params;
      const lancamento = this.lancamentos.get(String(id));
      if (!lancamento || lancamento.idUsuario !== idUsuario || lancamento.excluido) {
        return null;
      }
      return this.comoLinha(lancamento) as T;
    }

    throw new Error(`Consulta SQL inesperada no teste: ${sql}`);
  }

  async getAllAsync<T>(sql: string, ...params: ParametroSql[]): Promise<T[]> {
    if (!sql.toUpperCase().includes('FROM LANCAMENTO')) {
      throw new Error(`Consulta SQL inesperada no teste: ${sql}`);
    }
    const idUsuario = params[0];
    return [...this.lancamentos.values()]
      .filter((lancamento) => lancamento.idUsuario === idUsuario && !lancamento.excluido)
      .sort((a, b) => b.data.localeCompare(a.data))
      .map((lancamento) => this.comoLinha(lancamento) as T);
  }

  private comoLinha(lancamento: LancamentoArmazenado) {
    return {
      id_lancamento: lancamento.id,
      id_categoria: lancamento.idCategoria,
      tipo: lancamento.tipo,
      valor: lancamento.valor,
      data: lancamento.data,
      descricao: lancamento.descricao,
    };
  }
}

const dadosValidos: DadosLancamento = {
  tipo: 'despesa',
  valor: 12.349,
  data: '2026-01-10T12:00:00.000Z',
  descricao: '  Mercado  ',
  categoriaId: 'alimentacao',
};

describe('lancamentoRepository', () => {
  let banco: BancoSqliteFake;
  const executarOperacao = jest.mocked(runDatabaseOperation);

  beforeEach(() => {
    banco = new BancoSqliteFake();
    executarOperacao.mockReset();
    executarOperacao.mockImplementation(<T>(operacao: (database: SQLiteDatabase) => Promise<T>) =>
      operacao(banco as unknown as SQLiteDatabase),
    );
  });

  test('cria lançamentos normalizando descrição, valor e data', async () => {
    const criado = await lancamentoRepository.criar('usuario-1', dadosValidos);

    expect(criado).toMatchObject({
      valor: 12.35,
      descricao: 'Mercado',
      data: '2026-01-10T12:00:00.000Z',
      categoriaId: 'alimentacao',
    });
    expect(await lancamentoRepository.obterPorId('usuario-1', criado.id)).toEqual(criado);
    expect(banco.usuarios.has('usuario-1')).toBe(true);
  });

  test('atualiza e exclui logicamente sem retornar o lançamento excluído', async () => {
    const criado = await lancamentoRepository.criar('usuario-1', dadosValidos);
    const atualizado = await lancamentoRepository.atualizar('usuario-1', criado.id, {
      ...dadosValidos,
      valor: 45,
      descricao: 'Aluguel',
    });

    expect(atualizado).toMatchObject({ valor: 45, descricao: 'Aluguel' });

    await lancamentoRepository.excluir('usuario-1', criado.id);

    expect(await lancamentoRepository.listar('usuario-1')).toEqual([]);
    expect(await lancamentoRepository.obterPorId('usuario-1', criado.id)).toBeNull();
    expect(banco.lancamentos.get(criado.id)?.excluido).toBe(1);
  });

  test('isola listagem e alterações pelo UID do usuário', async () => {
    const doUsuario1 = await lancamentoRepository.criar('usuario-1', dadosValidos);
    await lancamentoRepository.criar('usuario-2', dadosValidos);

    expect(await lancamentoRepository.listar('usuario-1')).toHaveLength(1);
    expect(await lancamentoRepository.listar('usuario-2')).toHaveLength(1);
    expect(await lancamentoRepository.obterPorId('usuario-2', doUsuario1.id)).toBeNull();
    await expect(lancamentoRepository.excluir('usuario-2', doUsuario1.id)).rejects.toThrow(
      'não encontrado',
    );
    expect(await lancamentoRepository.obterPorId('usuario-1', doUsuario1.id)).toEqual(doUsuario1);
  });

  test('rejeita dados inválidos antes de acessar o banco', async () => {
    await expect(
      lancamentoRepository.criar('usuario-1', { ...dadosValidos, valor: 0 }),
    ).rejects.toThrow('valor maior que zero');
    await expect(
      lancamentoRepository.criar('usuario-1', { ...dadosValidos, data: 'data inválida' }),
    ).rejects.toThrow('Data do lançamento inválida');
    await expect(
      lancamentoRepository.criar('usuario-1', { ...dadosValidos, descricao: '   ' }),
    ).rejects.toThrow('Informe uma descrição');
    await expect(lancamentoRepository.criar('  ', dadosValidos)).rejects.toThrow('autenticado');

    expect(executarOperacao).not.toHaveBeenCalled();
  });

  test('rejeita categoria incompatível com o tipo do lançamento e faz rollback', async () => {
    await expect(
      lancamentoRepository.criar('usuario-1', {
        ...dadosValidos,
        categoriaId: 'salario',
      }),
    ).rejects.toThrow('não corresponde ao tipo');

    expect(banco.usuarios.size).toBe(0);
    expect(banco.lancamentos.size).toBe(0);
  });

  test('retorna erro ao editar lançamento inexistente', async () => {
    await expect(
      lancamentoRepository.atualizar('usuario-1', 'inexistente', dadosValidos),
    ).rejects.toThrow('não encontrado');
  });
});
