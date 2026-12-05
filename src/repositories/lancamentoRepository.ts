import { v4 as uuid } from 'uuid';
import type { SQLiteDatabase } from 'expo-sqlite';
import { runDatabaseOperation } from '../database';
import { ensureLocalUser } from '../database/users';
import { categoriaRepository } from './categoriaRepository';
import { NaoEncontradoError, type Observavel } from './memory';
import type { Lancamento, TipoLancamento } from '../types';

export type DadosLancamento = {
  tipo: TipoLancamento;
  valor: number;
  data: string;
  descricao: string;
  categoriaId: string;
};

export interface LancamentoRepository extends Observavel {
  listar(idUsuario: string): Promise<Lancamento[]>;
  obterPorId(idUsuario: string, id: string): Promise<Lancamento | null>;
  criar(idUsuario: string, dados: DadosLancamento): Promise<Lancamento>;
  atualizar(idUsuario: string, id: string, dados: DadosLancamento): Promise<Lancamento>;
  excluir(idUsuario: string, id: string): Promise<void>;
}

interface LancamentoRow {
  id_lancamento: string;
  id_categoria: string;
  tipo: TipoLancamento;
  valor: number;
  data: string;
  descricao: string;
}

interface CategoriaRow {
  id_usuario: string | null;
  tipo: TipoLancamento;
  excluido: number;
}

function validarUsuario(idUsuario: string): void {
  if (!idUsuario.trim()) {
    throw new Error('É necessário estar autenticado para acessar os lançamentos.');
  }
}

function validarDadosLancamento(dados: DadosLancamento): DadosLancamento {
  if (dados.tipo !== 'receita' && dados.tipo !== 'despesa') {
    throw new Error('Tipo de lançamento inválido.');
  }

  const valor = Number(dados.valor.toFixed(2));
  if (!Number.isFinite(dados.valor) || valor <= 0) {
    throw new Error('Informe um valor maior que zero.');
  }
  if (!dados.categoriaId || !dados.categoriaId.trim()) {
    throw new Error('Selecione uma categoria.');
  }
  if (!dados.data || !Number.isFinite(Date.parse(dados.data))) {
    throw new Error('Data do lançamento inválida.');
  }

  const descricao = dados.descricao.trim();
  if (!descricao) {
    throw new Error('Informe uma descrição.');
  }
  if (descricao.length > 120) {
    throw new Error('A descrição deve ter no máximo 120 caracteres.');
  }

  return {
    ...dados,
    valor,
    data: new Date(dados.data).toISOString(),
    descricao,
  };
}

function mapearLancamento(row: LancamentoRow): Lancamento {
  return {
    id: row.id_lancamento,
    categoriaId: row.id_categoria,
    tipo: row.tipo,
    valor: row.valor,
    data: row.data,
    descricao: row.descricao,
  };
}

async function registrarCategoria(
  database: SQLiteDatabase,
  idUsuario: string,
  dados: DadosLancamento,
): Promise<void> {
  const categoria = await categoriaRepository.obterPorId(dados.categoriaId);
  if (!categoria || categoria.excluido || categoria.tipo !== dados.tipo) {
    throw new Error('A categoria selecionada não existe ou não corresponde ao tipo do lançamento.');
  }

  const donoCategoria = categoria.padrao ? null : idUsuario;
  await database.runAsync(
    `INSERT OR IGNORE INTO CATEGORIA
      (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, excluido, status_sincronizacao)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pendente')`,
    categoria.id,
    donoCategoria,
    categoria.nome,
    categoria.tipo,
    categoria.cor,
    categoria.icone,
    Number(categoria.padrao),
  );

  const categoriaSalva = await database.getFirstAsync<CategoriaRow>(
    `SELECT id_usuario, tipo, excluido
     FROM CATEGORIA
     WHERE id_categoria = ?
       AND (id_usuario IS NULL OR id_usuario = ?)
       AND tipo = ?
       AND excluido = 0`,
    categoria.id,
    idUsuario,
    dados.tipo,
  );

  if (!categoriaSalva) {
    throw new Error('A categoria não está disponível para este usuário.');
  }
}

const listeners = new Set<() => void>();
const notificarAlteracao = () => listeners.forEach((listener) => listener());

export const lancamentoRepository: LancamentoRepository = {
  observar(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  async listar(idUsuario) {
    validarUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<LancamentoRow>(
        `SELECT id_lancamento, id_categoria, tipo, valor, data, descricao
         FROM LANCAMENTO
         WHERE id_usuario = ? AND excluido = 0
         ORDER BY data DESC`,
        idUsuario,
      );
      return rows.map(mapearLancamento);
    });
  },

  async obterPorId(idUsuario, id) {
    validarUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const row = await database.getFirstAsync<LancamentoRow>(
        `SELECT id_lancamento, id_categoria, tipo, valor, data, descricao
         FROM LANCAMENTO
         WHERE id_usuario = ? AND id_lancamento = ? AND excluido = 0`,
        idUsuario,
        id,
      );
      return row ? mapearLancamento(row) : null;
    });
  },

  async criar(idUsuario, dados) {
    validarUsuario(idUsuario);
    const validado = validarDadosLancamento(dados);
    const id = uuid();
    const lancamento: Lancamento = {
      id,
      tipo: validado.tipo,
      valor: validado.valor,
      data: validado.data,
      descricao: validado.descricao,
      categoriaId: validado.categoriaId,
    };

    await runDatabaseOperation(async (database) => {
      await database.withTransactionAsync(async () => {
        await ensureLocalUser(database, idUsuario);
        await registrarCategoria(database, idUsuario, validado);
        await database.runAsync(
          `INSERT INTO LANCAMENTO
            (id_lancamento, id_usuario, id_categoria, tipo, valor, data, descricao, excluido, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pendente')`,
          id,
          idUsuario,
          validado.categoriaId,
          validado.tipo,
          validado.valor,
          validado.data,
          validado.descricao,
        );
      });
    });

    notificarAlteracao();
    return lancamento;
  },

  async atualizar(idUsuario, id, dados) {
    validarUsuario(idUsuario);
    const validado = validarDadosLancamento(dados);
    const lancamento: Lancamento = {
      id,
      tipo: validado.tipo,
      valor: validado.valor,
      data: validado.data,
      descricao: validado.descricao,
      categoriaId: validado.categoriaId,
    };

    await runDatabaseOperation(async (database) => {
      await database.withTransactionAsync(async () => {
        await ensureLocalUser(database, idUsuario);
        await registrarCategoria(database, idUsuario, validado);
        const result = await database.runAsync(
          `UPDATE LANCAMENTO
           SET id_categoria = ?, tipo = ?, valor = ?, data = ?, descricao = ?,
               data_atualizacao = ?, status_sincronizacao = 'pendente'
           WHERE id_usuario = ? AND id_lancamento = ? AND excluido = 0`,
          validado.categoriaId,
          validado.tipo,
          validado.valor,
          validado.data,
          validado.descricao,
          new Date().toISOString(),
          idUsuario,
          id,
        );

        if (result.changes === 0) {
          throw new NaoEncontradoError('Lançamento', id);
        }
      });
    });

    notificarAlteracao();
    return lancamento;
  },

  async excluir(idUsuario, id) {
    validarUsuario(idUsuario);
    await runDatabaseOperation(async (database) => {
      const result = await database.runAsync(
        `UPDATE LANCAMENTO
         SET excluido = 1, data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE id_usuario = ? AND id_lancamento = ? AND excluido = 0`,
        new Date().toISOString(),
        idUsuario,
        id,
      );

      if (result.changes === 0) {
        throw new NaoEncontradoError('Lançamento', id);
      }
    });

    notificarAlteracao();
  },
};
