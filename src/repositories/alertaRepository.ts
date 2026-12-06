import { v4 as uuid } from 'uuid';
import { runDatabaseOperation } from '../database';
import type { Alerta, NivelAlerta } from '../types';
import { agora, criarNotificador, exigirUsuario, type Observavel } from './base';
import type { RepositorioSincronizavel, StatusSincronizacao } from './sincronizacao';

export type DadosAlerta = Omit<Alerta, 'id' | 'lido'>;

export interface AlertaRepository extends Observavel, RepositorioSincronizavel<Alerta> {
  listar(idUsuario: string): Promise<Alerta[]>;
  criarSeNaoExistir(idUsuario: string, dados: DadosAlerta): Promise<Alerta | null>;
  marcarComoLido(idUsuario: string, id: string): Promise<void>;
  marcarTodosComoLidos(idUsuario: string): Promise<void>;
}

interface AlertaRow {
  id_alerta: string;
  id_orcamento: string;
  nivel: NivelAlerta;
  data_hora: string;
  percentual_atingido: number;
  mensagem: string;
  lido: number;
  data_atualizacao: string;
  status_sincronizacao: StatusSincronizacao;
}

const COLUNAS = `a.id_alerta, a.id_orcamento, a.nivel, a.data_hora, a.percentual_atingido, a.mensagem, a.lido,
  a.data_atualizacao, a.status_sincronizacao`;

const DO_USUARIO = `id_orcamento IN (SELECT id_orcamento FROM ORCAMENTO WHERE id_usuario = ?)`;

function mapear(row: AlertaRow): Alerta {
  return {
    id: row.id_alerta,
    orcamentoId: row.id_orcamento,
    nivel: row.nivel,
    dataHora: row.data_hora,
    percentualAtingido: row.percentual_atingido,
    mensagem: row.mensagem,
    lido: row.lido === 1,
  };
}

const notificador = criarNotificador();

export const alertaRepository: AlertaRepository = {
  observar: notificador.observar,

  async listar(idUsuario) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<AlertaRow>(
        `SELECT ${COLUNAS} FROM ALERTA a
         JOIN ORCAMENTO o ON o.id_orcamento = a.id_orcamento
         WHERE o.id_usuario = ? AND o.excluido = 0
         ORDER BY a.data_hora DESC`,
        idUsuario,
      );
      return rows.map(mapear);
    });
  },

  async criarSeNaoExistir(idUsuario, dados) {
    exigirUsuario(idUsuario);
    if (dados.nivel !== 'alerta' && dados.nivel !== 'limite') throw new Error('Nível de alerta inválido.');

    const alerta: Alerta = { ...dados, id: uuid(), lido: false };
    const criado = await runDatabaseOperation(async (database) => {
      const result = await database.runAsync(
        `INSERT OR IGNORE INTO ALERTA
          (id_alerta, id_orcamento, nivel, data_hora, percentual_atingido, mensagem, lido,
           data_atualizacao, status_sincronizacao)
         SELECT ?, id_orcamento, ?, ?, ?, ?, 0, ?, 'pendente'
         FROM ORCAMENTO
         WHERE id_orcamento = ? AND id_usuario = ? AND excluido = 0`,
        alerta.id,
        alerta.nivel,
        alerta.dataHora,
        alerta.percentualAtingido,
        alerta.mensagem,
        agora(),
        alerta.orcamentoId,
        idUsuario,
      );
      return result.changes > 0;
    });

    if (!criado) return null;
    notificador.notificar();
    return alerta;
  },

  async marcarComoLido(idUsuario, id) {
    exigirUsuario(idUsuario);
    const alterou = await runDatabaseOperation(async (database) => {
      const result = await database.runAsync(
        `UPDATE ALERTA
         SET lido = 1, data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE id_alerta = ? AND lido = 0 AND ${DO_USUARIO}`,
        agora(),
        id,
        idUsuario,
      );
      return result.changes > 0;
    });
    if (alterou) notificador.notificar();
  },

  async marcarTodosComoLidos(idUsuario) {
    exigirUsuario(idUsuario);
    const alterou = await runDatabaseOperation(async (database) => {
      const result = await database.runAsync(
        `UPDATE ALERTA
         SET lido = 1, data_atualizacao = ?, status_sincronizacao = 'pendente'
         WHERE lido = 0 AND ${DO_USUARIO}`,
        agora(),
        idUsuario,
      );
      return result.changes > 0;
    });
    if (alterou) notificador.notificar();
  },

  async listarPendentes(idUsuario) {
    exigirUsuario(idUsuario);
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<AlertaRow>(
        `SELECT ${COLUNAS} FROM ALERTA a
         WHERE ${DO_USUARIO} AND a.status_sincronizacao <> 'sincronizado'`,
        idUsuario,
      );
      return rows.map((row) => ({
        id: row.id_alerta,
        dados: mapear(row),
        excluido: false,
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
          `UPDATE ALERTA SET status_sincronizacao = 'sincronizado'
           WHERE id_alerta = ? AND data_atualizacao = ? AND ${DO_USUARIO}`,
          id,
          dataAtualizacao,
          idUsuario,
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
          `UPDATE ALERTA SET status_sincronizacao = 'erro'
           WHERE id_alerta = ? AND status_sincronizacao = 'pendente' AND ${DO_USUARIO}`,
          id,
          idUsuario,
        );
        total += result.changes;
      }
      return total;
    });
  },
};
