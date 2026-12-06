import { v4 as uuid } from 'uuid';
import type { SQLiteDatabase } from 'expo-sqlite';
import { runDatabaseOperation } from '../database';
import { ensureLocalUser } from '../database/users';
import type { Categoria, IconName, TipoLancamento } from '../types';
import { normalize } from '../utils/format';
import { agora, criarNotificador, exigirUsuario, NaoEncontradoError, type Observavel } from './base';
import type { RepositorioSincronizavel, StatusSincronizacao } from './sincronizacao';

export type DadosCategoria = Pick<Categoria, 'nome' | 'tipo' | 'cor' | 'icone'>;

export interface CategoriaRepository extends Observavel, RepositorioSincronizavel<Categoria> {
  listar(idUsuario: string): Promise<Categoria[]>;
  obterPorId(idUsuario: string, id: string): Promise<Categoria | null>;
  criar(idUsuario: string, dados: DadosCategoria): Promise<Categoria>;
  atualizar(idUsuario: string, id: string, dados: DadosCategoria): Promise<Categoria>;
  excluir(idUsuario: string, id: string): Promise<void>;
}

export const NOME_CATEGORIA_MAX = 30;

interface CategoriaRow {
  id_categoria: string;
  nome: string;
  tipo: TipoLancamento;
  cor: string;
  icone: string;
  padrao: number;
  excluido: number;
  data_atualizacao: string | null;
  status_sincronizacao: StatusSincronizacao;
}

const COLUNAS = `id_categoria, nome, tipo, cor, icone, padrao, excluido, data_atualizacao, status_sincronizacao`;

function mapear(row: CategoriaRow): Categoria {
  return {
    id: row.id_categoria,
    nome: row.nome,
    tipo: row.tipo,
    cor: row.cor,
    icone: row.icone as IconName,
    padrao: row.padrao === 1,
    excluido: row.excluido === 1,
  };
}

function validar(dados: DadosCategoria): DadosCategoria {
  const nome = dados.nome.trim();
  if (!nome) throw new Error('Informe um nome.');
  if (nome.length > NOME_CATEGORIA_MAX) throw new Error(`Use até ${NOME_CATEGORIA_MAX} caracteres.`);
  if (dados.tipo !== 'receita' && dados.tipo !== 'despesa') throw new Error('Tipo de categoria inválido.');
  if (!dados.cor.trim() || !dados.icone.trim()) throw new Error('Escolha uma cor e um ícone.');
  return { ...dados, nome };
}

async function garantirNomeUnico(
  database: SQLiteDatabase,
  idUsuario: string,
  nome: string,
  tipo: TipoLancamento,
  idIgnorado: string | null,
): Promise<void> {
  const rows = await database.getAllAsync<{ id_categoria: string; nome: string }>(
    `SELECT id_categoria, nome FROM CATEGORIA
     WHERE (id_usuario IS NULL OR id_usuario = ?) AND tipo = ? AND excluido = 0`,
    idUsuario,
    tipo,
  );
  const repetido = rows.some((r) => r.id_categoria !== idIgnorado && normalize(r.nome) === normalize(nome));
  if (repetido) throw new Error(`Já existe uma categoria de ${tipo} com esse nome.`);
}

async function buscar(database: SQLiteDatabase, idUsuario: string, id: string): Promise<CategoriaRow | null> {
  return database.getFirstAsync<CategoriaRow>(
    `SELECT ${COLUNAS} FROM CATEGORIA
     WHERE id_categoria = ? AND (id_usuario IS NULL OR id_usuario = ?)`,
    id,
    idUsuario,
  );
}

const notificador = criarNotificador();

export const categoriaRepository: CategoriaRepository = {
  observar: notificador.observar,

  async listar(idUsuario) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<CategoriaRow>(
        `SELECT ${COLUNAS} FROM CATEGORIA
         WHERE id_usuario IS NULL OR id_usuario = ?
         ORDER BY padrao DESC, nome COLLATE NOCASE`,
        idUsuario,
      );
      return rows.map(mapear);
    });
  },

  async obterPorId(idUsuario, id) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const row = await buscar(database, idUsuario, id);
      return row ? mapear(row) : null;
    });
  },

  async criar(idUsuario, dados) {
    exigirUsuario(idUsuario);
    const validado = validar(dados);
    const categoria: Categoria = { ...validado, id: uuid(), padrao: false, excluido: false };

    await runDatabaseOperation(async (database) => {
      await database.withTransactionAsync(async () => {
        await ensureLocalUser(database, idUsuario);
        await garantirNomeUnico(database, idUsuario, validado.nome, validado.tipo, null);
        await database.runAsync(
          `INSERT INTO CATEGORIA
            (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, excluido, data_atualizacao, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 'pendente')`,
          categoria.id,
          idUsuario,
          categoria.nome,
          categoria.tipo,
          categoria.cor,
          categoria.icone,
          agora(),
        );
      });
    });

    notificador.notificar();
    return categoria;
  },

  async atualizar(idUsuario, id, dados) {
    exigirUsuario(idUsuario);
    const validado = validar(dados);

    const atualizada = await runDatabaseOperation(async (database) => {
      const atual = await buscar(database, idUsuario, id);
      if (!atual || atual.excluido) throw new NaoEncontradoError('Categoria', id);
      if (atual.padrao) throw new Error('Categorias padrão não podem ser alteradas.');

      await garantirNomeUnico(database, idUsuario, validado.nome, atual.tipo, id);
      await database.runAsync(
        `UPDATE CATEGORIA
         SET nome = ?, cor = ?, icone = ?, data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE id_categoria = ? AND id_usuario = ? AND padrao = 0 AND excluido = 0`,
        validado.nome,
        validado.cor,
        validado.icone,
        agora(),
        id,
        idUsuario,
      );
      return { ...mapear(atual), nome: validado.nome, cor: validado.cor, icone: validado.icone };
    });

    notificador.notificar();
    return atualizada;
  },

  async excluir(idUsuario, id) {
    exigirUsuario(idUsuario);
    await runDatabaseOperation(async (database) => {
      const atual = await buscar(database, idUsuario, id);
      if (!atual || atual.excluido) throw new NaoEncontradoError('Categoria', id);
      if (atual.padrao) throw new Error('Categorias padrão não podem ser excluídas.');

      await database.runAsync(
        `UPDATE CATEGORIA
         SET excluido = 1, data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE id_categoria = ? AND id_usuario = ? AND padrao = 0`,
        agora(),
        id,
        idUsuario,
      );
    });

    notificador.notificar();
  },

  async listarPendentes(idUsuario) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<CategoriaRow>(
        `SELECT ${COLUNAS} FROM CATEGORIA
         WHERE id_usuario = ? AND status_sincronizacao <> 'sincronizado'`,
        idUsuario,
      );
      return rows.map((row) => ({
        id: row.id_categoria,
        dados: mapear(row),
        excluido: row.excluido === 1,
        dataAtualizacao: row.data_atualizacao ?? '',
      }));
    });
  },

  async marcarSincronizados(idUsuario, enviados) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      let total = 0;
      for (const { id, dataAtualizacao } of enviados) {
        const result = await database.runAsync(
          `UPDATE CATEGORIA SET status_sincronizacao = 'sincronizado'
           WHERE id_categoria = ? AND id_usuario = ? AND data_atualizacao = ?`,
          id,
          idUsuario,
          dataAtualizacao,
        );
        total += result.changes;
      }
      return total;
    });
  },

  async marcarComErro(idUsuario, ids) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      let total = 0;
      for (const id of ids) {
        const result = await database.runAsync(
          `UPDATE CATEGORIA SET status_sincronizacao = 'erro'
           WHERE id_categoria = ? AND id_usuario = ? AND status_sincronizacao = 'pendente'`,
          id,
          idUsuario,
        );
        total += result.changes;
      }
      return total;
    });
  },
};
