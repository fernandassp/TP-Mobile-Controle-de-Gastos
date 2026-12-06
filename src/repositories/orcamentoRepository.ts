import { v4 as uuid } from 'uuid';
import type { SQLiteDatabase } from 'expo-sqlite';
import { runDatabaseOperation } from '../database';
import { ensureLocalUser } from '../database/users';
import type { MesReferencia, Orcamento, TipoLancamento } from '../types';
import { agora, criarNotificador, exigirUsuario, NaoEncontradoError, type Observavel } from './base';
import type { RepositorioSincronizavel, StatusSincronizacao } from './sincronizacao';

export type DadosOrcamento = Pick<Orcamento, 'categoriaId' | 'mesReferencia' | 'valorLimite' | 'percentualAlerta'>;

export interface OrcamentoRepository extends Observavel, RepositorioSincronizavel<Orcamento> {
  listar(idUsuario: string, mes?: MesReferencia): Promise<Orcamento[]>;
  obterPorId(idUsuario: string, id: string): Promise<Orcamento | null>;
  criar(idUsuario: string, dados: DadosOrcamento): Promise<Orcamento>;
  atualizar(idUsuario: string, id: string, dados: DadosOrcamento): Promise<Orcamento>;
  excluir(idUsuario: string, id: string): Promise<void>;
}

export const PERCENTUAIS_ALERTA_PERMITIDOS = [50, 70, 80, 90];

interface OrcamentoRow {
  id_orcamento: string;
  id_categoria: string;
  mes_referencia: string;
  valor_limite: number;
  percentual_alerta: number;
  excluido: number;
  data_atualizacao: string;
  status_sincronizacao: StatusSincronizacao;
}

const COLUNAS = `id_orcamento, id_categoria, mes_referencia, valor_limite, percentual_alerta, excluido, data_atualizacao, status_sincronizacao`;

function mapear(row: OrcamentoRow): Orcamento {
  return {
    id: row.id_orcamento,
    categoriaId: row.id_categoria,
    mesReferencia: row.mes_referencia,
    valorLimite: row.valor_limite,
    percentualAlerta: row.percentual_alerta,
    excluido: row.excluido === 1,
  };
}

function validar(dados: DadosOrcamento): DadosOrcamento {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(dados.mesReferencia)) throw new Error('Mês de referência inválido.');
  const valorLimite = Number(dados.valorLimite.toFixed(2));
  if (!Number.isFinite(dados.valorLimite) || valorLimite <= 0) throw new Error('Informe um limite maior que zero.');
  if (!PERCENTUAIS_ALERTA_PERMITIDOS.includes(dados.percentualAlerta)) {
    throw new Error('Percentual de alerta inválido.');
  }
  if (!dados.categoriaId.trim()) throw new Error('Escolha uma categoria.');
  return { ...dados, valorLimite };
}

async function validarCategoriaENoMes(
  database: SQLiteDatabase,
  idUsuario: string,
  dados: DadosOrcamento,
  idIgnorado: string | null,
): Promise<void> {
  const categoria = await database.getFirstAsync<{ tipo: TipoLancamento }>(
    `SELECT tipo FROM CATEGORIA
     WHERE id_categoria = ? AND (id_usuario IS NULL OR id_usuario = ?) AND excluido = 0`,
    dados.categoriaId,
    idUsuario,
  );
  if (!categoria) throw new Error('A categoria escolhida não está disponível.');
  if (categoria.tipo !== 'despesa') throw new Error('Orçamentos são só para categorias de despesa.');

  const existente = await database.getFirstAsync<{ id_orcamento: string }>(
    `SELECT id_orcamento FROM ORCAMENTO
     WHERE id_usuario = ? AND id_categoria = ? AND mes_referencia = ? AND excluido = 0 AND id_orcamento <> ?`,
    idUsuario,
    dados.categoriaId,
    dados.mesReferencia,
    idIgnorado ?? '',
  );
  if (existente) throw new Error('Essa categoria já tem orçamento neste mês.');
}

async function buscarAtivo(database: SQLiteDatabase, idUsuario: string, id: string): Promise<OrcamentoRow | null> {
  return database.getFirstAsync<OrcamentoRow>(
    `SELECT ${COLUNAS} FROM ORCAMENTO WHERE id_orcamento = ? AND id_usuario = ? AND excluido = 0`,
    id,
    idUsuario,
  );
}

const notificador = criarNotificador();

export const orcamentoRepository: OrcamentoRepository = {
  observar: notificador.observar,

  async listar(idUsuario, mes) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = mes
        ? await database.getAllAsync<OrcamentoRow>(
            `SELECT ${COLUNAS} FROM ORCAMENTO
             WHERE id_usuario = ? AND mes_referencia = ? AND excluido = 0`,
            idUsuario,
            mes,
          )
        : await database.getAllAsync<OrcamentoRow>(
            `SELECT ${COLUNAS} FROM ORCAMENTO WHERE id_usuario = ? AND excluido = 0`,
            idUsuario,
          );
      return rows.map(mapear);
    });
  },

  async obterPorId(idUsuario, id) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const row = await buscarAtivo(database, idUsuario, id);
      return row ? mapear(row) : null;
    });
  },

  async criar(idUsuario, dados) {
    exigirUsuario(idUsuario);
    const validado = validar(dados);
    const orcamento: Orcamento = { ...validado, id: uuid(), excluido: false };

    await runDatabaseOperation(async (database) => {
      await database.withTransactionAsync(async () => {
        await ensureLocalUser(database, idUsuario);
        await validarCategoriaENoMes(database, idUsuario, validado, null);
        await database.runAsync(
          `INSERT INTO ORCAMENTO
            (id_orcamento, id_usuario, id_categoria, mes_referencia, valor_limite, percentual_alerta,
             data_atualizacao, excluido, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pendente')`,
          orcamento.id,
          idUsuario,
          orcamento.categoriaId,
          orcamento.mesReferencia,
          orcamento.valorLimite,
          orcamento.percentualAlerta,
          agora(),
        );
      });
    });

    notificador.notificar();
    return orcamento;
  },

  async atualizar(idUsuario, id, dados) {
    exigirUsuario(idUsuario);
    const validado = validar(dados);

    await runDatabaseOperation(async (database) => {
      const atual = await buscarAtivo(database, idUsuario, id);
      if (!atual) throw new NaoEncontradoError('Orçamento', id);
      await validarCategoriaENoMes(database, idUsuario, validado, id);
      await database.runAsync(
        `UPDATE ORCAMENTO
         SET id_categoria = ?, mes_referencia = ?, valor_limite = ?, percentual_alerta = ?,
             data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE id_orcamento = ? AND id_usuario = ? AND excluido = 0`,
        validado.categoriaId,
        validado.mesReferencia,
        validado.valorLimite,
        validado.percentualAlerta,
        agora(),
        id,
        idUsuario,
      );
    });

    notificador.notificar();
    return { ...validado, id, excluido: false };
  },

  async excluir(idUsuario, id) {
    exigirUsuario(idUsuario);
    await runDatabaseOperation(async (database) => {
      const result = await database.runAsync(
        `UPDATE ORCAMENTO
         SET excluido = 1, data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE id_orcamento = ? AND id_usuario = ? AND excluido = 0`,
        agora(),
        id,
        idUsuario,
      );
      if (result.changes === 0) throw new NaoEncontradoError('Orçamento', id);
    });

    notificador.notificar();
  },

  async listarPendentes(idUsuario) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<OrcamentoRow>(
        `SELECT ${COLUNAS} FROM ORCAMENTO
         WHERE id_usuario = ? AND status_sincronizacao <> 'sincronizado'`,
        idUsuario,
      );
      return rows.map((row) => ({
        id: row.id_orcamento,
        dados: mapear(row),
        excluido: row.excluido === 1,
        dataAtualizacao: row.data_atualizacao,
      }));
    });
  },

  async marcarSincronizados(idUsuario, enviados) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      let total = 0;
      for (const { id, dataAtualizacao } of enviados) {
        const result = await database.runAsync(
          `UPDATE ORCAMENTO SET status_sincronizacao = 'sincronizado'
           WHERE id_orcamento = ? AND id_usuario = ? AND data_atualizacao = ?`,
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
          `UPDATE ORCAMENTO SET status_sincronizacao = 'erro'
           WHERE id_orcamento = ? AND id_usuario = ? AND status_sincronizacao = 'pendente'`,
          id,
          idUsuario,
        );
        total += result.changes;
      }
      return total;
    });
  },
};
