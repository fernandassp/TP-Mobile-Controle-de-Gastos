import type { SQLiteDatabase } from 'expo-sqlite';

import { runDatabaseOperation } from '../../../database';
import { ensureLocalUser } from '../../../database/users';
import { alertaRepository } from '../../../repositories/alertaRepository';
import { categoriaRepository } from '../../../repositories/categoriaRepository';
import { orcamentoRepository } from '../../../repositories/orcamentoRepository';
import type {
  RegistroPendente,
  VersaoEnviada,
} from '../../../repositories/sincronizacao';
import type { Alerta, Categoria, Orcamento, TipoLancamento } from '../../../types';

export type ChaveEntidade =
  | 'categorias'
  | 'orcamentos'
  | 'lancamentos'
  | 'alertas';

export type RegistroLocal = {
  id: string;
  dataAtualizacao: string | null;
  statusSincronizacao: string;
  excluido: boolean;
};

export type ResultadoAplicacaoRemota = {
  aplicados: number;
  falhas: number;
};

export interface EntidadeSincronizavel {
  chave: ChaveEntidade;
  colecao: string;
  listarPendentes(idUsuario: string): Promise<RegistroPendente<unknown>[]>;
  marcarSincronizados(
    idUsuario: string,
    enviados: VersaoEnviada[],
  ): Promise<number>;
  marcarComErro(idUsuario: string, ids: string[]): Promise<number>;
  paraRemoto(
    idUsuario: string,
    registro: RegistroPendente<unknown>,
  ): Record<string, unknown>;
  /**
   * Aplica os documentos remotos somente quando eles são mais recentes que a
   * versão local (last-write-wins por `data_atualizacao`). Registros locais com
   * alterações pendentes e mais novas são preservados para o próximo envio.
   */
  aplicarRemotos(
    idUsuario: string,
    remotos: Record<string, unknown>[],
  ): Promise<ResultadoAplicacaoRemota>;
}

type LancamentoRemoto = {
  id_lancamento: string;
  id_usuario: string;
  id_categoria: string;
  tipo: TipoLancamento;
  valor: number;
  data: string;
  descricao: string;
  data_criacao: string | null;
  data_atualizacao: string | null;
  excluido: number;
};

type LocalRow = {
  id: string;
  data_atualizacao: string | null;
  status_sincronizacao: string;
  excluido: number;
};

function texto(valor: unknown, padrao = ''): string {
  if (typeof valor === 'string') return valor;
  if (valor === null || valor === undefined) return padrao;
  return String(valor);
}

function numero(valor: unknown, padrao = 0): number {
  const convertido = Number(valor);
  return Number.isFinite(convertido) ? convertido : padrao;
}

function inteiroBooleano(valor: unknown): number {
  return valor === true || valor === 1 || valor === '1' ? 1 : 0;
}

/** Converte ISO 8601, Date e Timestamp do Firestore em milissegundos. */
export function timestamp(valor: unknown): number {
  if (typeof valor === 'string') {
    const texto = valor.trim();
    // O SQLite grava datetime('now') como "AAAA-MM-DD HH:MM:SS" em UTC, sem
    // indicar o fuso. Sem o "T"/"Z", o Date.parse interpretaria a data como
    // hora local, deslocando a comparação em relação ao ISO gravado no app.
    const normalizado = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(texto)
      ? `${texto.replace(' ', 'T')}Z`
      : texto;
    const data = Date.parse(normalizado);
    return Number.isFinite(data) ? data : 0;
  }

  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor : 0;
  }

  if (valor instanceof Date) {
    return valor.getTime();
  }

  if (valor && typeof valor === 'object') {
    const objeto = valor as {
      toDate?: () => Date;
      seconds?: number;
      nanoseconds?: number;
    };

    if (typeof objeto.toDate === 'function') {
      return objeto.toDate().getTime();
    }

    if (typeof objeto.seconds === 'number') {
      return objeto.seconds * 1000 + Math.floor((objeto.nanoseconds ?? 0) / 1e6);
    }
  }

  return 0;
}

export function remotoMaisRecente(
  remoto: unknown,
  local: unknown,
): boolean {
  const dataRemota = timestamp(remoto);
  const dataLocal = timestamp(local);

  return dataRemota > 0 && dataRemota > dataLocal;
}

function mapearLocais(rows: LocalRow[]): Map<string, RegistroLocal> {
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        dataAtualizacao: row.data_atualizacao,
        statusSincronizacao: row.status_sincronizacao,
        excluido: Number(row.excluido) === 1,
      },
    ]),
  );
}

async function listarLocaisLancamentos(
  database: SQLiteDatabase,
  idUsuario: string,
): Promise<Map<string, RegistroLocal>> {
  const rows = await database.getAllAsync<LocalRow>(
    `SELECT id_lancamento AS id, data_atualizacao, status_sincronizacao, excluido
     FROM LANCAMENTO
     WHERE id_usuario = ?`,
    idUsuario,
  );

  return mapearLocais(rows);
}

async function listarLocaisCategorias(
  database: SQLiteDatabase,
  idUsuario: string,
): Promise<Map<string, RegistroLocal>> {
  const rows = await database.getAllAsync<LocalRow>(
    `SELECT id_categoria AS id, data_atualizacao, status_sincronizacao, excluido
     FROM CATEGORIA
     WHERE id_usuario = ?`,
    idUsuario,
  );

  return mapearLocais(rows);
}

async function listarLocaisOrcamentos(
  database: SQLiteDatabase,
  idUsuario: string,
): Promise<Map<string, RegistroLocal>> {
  const rows = await database.getAllAsync<LocalRow>(
    `SELECT id_orcamento AS id, data_atualizacao, status_sincronizacao, excluido
     FROM ORCAMENTO
     WHERE id_usuario = ?`,
    idUsuario,
  );

  return mapearLocais(rows);
}

async function listarLocaisAlertas(
  database: SQLiteDatabase,
  idUsuario: string,
): Promise<Map<string, RegistroLocal>> {
  const rows = await database.getAllAsync<LocalRow>(
    `SELECT a.id_alerta AS id, a.data_atualizacao, a.status_sincronizacao, 0 AS excluido
     FROM ALERTA a
     JOIN ORCAMENTO o ON o.id_orcamento = a.id_orcamento
     WHERE o.id_usuario = ?`,
    idUsuario,
  );

  return mapearLocais(rows);
}

function normalizarLancamentoRemoto(
  idUsuario: string,
  remoto: Record<string, unknown>,
): LancamentoRemoto | null {
  const id = texto(remoto.id_lancamento ?? remoto.id);
  const dono = texto(remoto.id_usuario);
  const categoria = texto(remoto.id_categoria);
  const tipo = remoto.tipo === 'receita' ? 'receita' : remoto.tipo === 'despesa' ? 'despesa' : null;
  const valor = numero(remoto.valor);
  const data = texto(remoto.data);

  if (!id || dono !== idUsuario || !categoria || !tipo) return null;
  if (valor <= 0 || !Number.isFinite(Date.parse(data))) return null;

  return {
    id_lancamento: id,
    id_usuario: dono,
    id_categoria: categoria,
    tipo,
    valor,
    data,
    descricao: texto(remoto.descricao),
    data_criacao: texto(remoto.data_criacao) || null,
    data_atualizacao: texto(remoto.data_atualizacao) || null,
    excluido: inteiroBooleano(remoto.excluido),
  };
}

function normalizarCategoriaRemota(
  idUsuario: string,
  remoto: Record<string, unknown>,
): {
  id: string;
  nome: string;
  tipo: TipoLancamento;
  cor: string;
  icone: string;
  padrao: number;
  excluido: number;
  dataAtualizacao: string;
} | null {
  const id = texto(remoto.id_categoria ?? remoto.id);
  const dono = texto(remoto.id_usuario);
  const tipo = remoto.tipo === 'receita' ? 'receita' : remoto.tipo === 'despesa' ? 'despesa' : null;
  const nome = texto(remoto.nome);
  const dataAtualizacao = texto(remoto.data_atualizacao);

  if (!id || dono !== idUsuario || !tipo || !nome) return null;

  return {
    id,
    nome,
    tipo,
    cor: texto(remoto.cor, '#32AFA7'),
    icone: texto(remoto.icone, 'pricetag-outline'),
    padrao: inteiroBooleano(remoto.padrao),
    excluido: inteiroBooleano(remoto.excluido),
    dataAtualizacao,
  };
}

function normalizarOrcamentoRemoto(
  idUsuario: string,
  remoto: Record<string, unknown>,
): {
  id: string;
  categoriaId: string;
  mesReferencia: string;
  valorLimite: number;
  percentualAlerta: number;
  excluido: number;
  dataAtualizacao: string;
} | null {
  const id = texto(remoto.id_orcamento ?? remoto.id);
  const dono = texto(remoto.id_usuario);
  const categoriaId = texto(remoto.id_categoria);
  const mesReferencia = texto(remoto.mes_referencia);
  const valorLimite = numero(remoto.valor_limite);
  const percentualAlerta = numero(remoto.percentual_alerta, 80);
  const dataAtualizacao = texto(remoto.data_atualizacao);

  if (!id || dono !== idUsuario || !categoriaId) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mesReferencia)) return null;
  if (valorLimite <= 0 || ![50, 70, 80, 90].includes(percentualAlerta)) return null;

  return {
    id,
    categoriaId,
    mesReferencia,
    valorLimite,
    percentualAlerta,
    excluido: inteiroBooleano(remoto.excluido),
    dataAtualizacao,
  };
}

function normalizarAlertaRemoto(
  idUsuario: string,
  remoto: Record<string, unknown>,
): {
  id: string;
  orcamentoId: string;
  nivel: 'alerta' | 'limite';
  dataHora: string;
  percentualAtingido: number;
  mensagem: string;
  lido: number;
  dataAtualizacao: string;
} | null {
  const id = texto(remoto.id_alerta ?? remoto.id);
  const dono = texto(remoto.id_usuario);
  const orcamentoId = texto(remoto.id_orcamento);
  const nivel = remoto.nivel === 'limite' ? 'limite' : remoto.nivel === 'alerta' ? 'alerta' : null;
  const dataAtualizacao = texto(remoto.data_atualizacao);

  if (!id || !orcamentoId || !nivel) return null;
  if (dono && dono !== idUsuario) return null;

  return {
    id,
    orcamentoId,
    nivel,
    dataHora: texto(remoto.data_hora, new Date().toISOString()),
    percentualAtingido: Math.max(0, Math.round(numero(remoto.percentual_atingido))),
    mensagem: texto(remoto.mensagem, 'Orçamento próximo do limite.'),
    lido: inteiroBooleano(remoto.lido),
    dataAtualizacao,
  };
}

async function aplicarLancamentosRemotos(
  database: SQLiteDatabase,
  idUsuario: string,
  remotos: Record<string, unknown>[],
): Promise<ResultadoAplicacaoRemota> {
  const locais = await listarLocaisLancamentos(database, idUsuario);
  let aplicados = 0;
  let falhas = 0;

  await database.withTransactionAsync(async () => {
    await ensureLocalUser(database, idUsuario);

    for (const item of remotos) {
      const remoto = normalizarLancamentoRemoto(idUsuario, item);
      if (!remoto) continue;

      const local = locais.get(remoto.id_lancamento);
      if (local && !remotoMaisRecente(remoto.data_atualizacao, local.dataAtualizacao)) {
        continue;
      }

      try {
        await database.runAsync(
          `INSERT INTO LANCAMENTO
            (id_lancamento, id_usuario, id_categoria, tipo, valor, data, descricao,
             data_criacao, data_atualizacao, excluido, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')), ?, 'sincronizado')
           ON CONFLICT(id_lancamento) DO UPDATE SET
             id_usuario = excluded.id_usuario,
             id_categoria = excluded.id_categoria,
             tipo = excluded.tipo,
             valor = excluded.valor,
             data = excluded.data,
             descricao = excluded.descricao,
             data_criacao = excluded.data_criacao,
             data_atualizacao = excluded.data_atualizacao,
             excluido = excluded.excluido,
             status_sincronizacao = 'sincronizado'`,
          remoto.id_lancamento,
          idUsuario,
          remoto.id_categoria,
          remoto.tipo,
          remoto.valor,
          remoto.data,
          remoto.descricao,
          remoto.data_criacao,
          remoto.data_atualizacao,
          remoto.excluido,
        );
        aplicados++;
      } catch (error) {
        falhas++;
        console.error(
          `[SYNC] Não foi possível aplicar o lançamento remoto ${remoto.id_lancamento}:`,
          error,
        );
      }
    }
  });

  return { aplicados, falhas };
}

async function aplicarCategoriasRemotas(
  database: SQLiteDatabase,
  idUsuario: string,
  remotos: Record<string, unknown>[],
): Promise<ResultadoAplicacaoRemota> {
  const locais = await listarLocaisCategorias(database, idUsuario);
  let aplicados = 0;
  let falhas = 0;

  await database.withTransactionAsync(async () => {
    await ensureLocalUser(database, idUsuario);

    for (const item of remotos) {
      const remoto = normalizarCategoriaRemota(idUsuario, item);
      if (!remoto) continue;

      const local = locais.get(remoto.id);
      if (local && !remotoMaisRecente(remoto.dataAtualizacao, local.dataAtualizacao)) {
        continue;
      }

      try {
        await database.runAsync(
          `INSERT INTO CATEGORIA
            (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, excluido,
             data_atualizacao, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), 'sincronizado')
           ON CONFLICT(id_categoria) DO UPDATE SET
             id_usuario = excluded.id_usuario,
             nome = excluded.nome,
             tipo = excluded.tipo,
             cor = excluded.cor,
             icone = excluded.icone,
             padrao = excluded.padrao,
             excluido = excluded.excluido,
             data_atualizacao = excluded.data_atualizacao,
             status_sincronizacao = 'sincronizado'`,
          remoto.id,
          idUsuario,
          remoto.nome,
          remoto.tipo,
          remoto.cor,
          remoto.icone,
          remoto.padrao,
          remoto.excluido,
          remoto.dataAtualizacao,
        );
        aplicados++;
      } catch (error) {
        falhas++;
        console.error(
          `[SYNC] Não foi possível aplicar a categoria remota ${remoto.id}:`,
          error,
        );
      }
    }
  });

  return { aplicados, falhas };
}

async function aplicarOrcamentosRemotos(
  database: SQLiteDatabase,
  idUsuario: string,
  remotos: Record<string, unknown>[],
): Promise<ResultadoAplicacaoRemota> {
  const locais = await listarLocaisOrcamentos(database, idUsuario);
  let aplicados = 0;
  let falhas = 0;

  await database.withTransactionAsync(async () => {
    await ensureLocalUser(database, idUsuario);

    for (const item of remotos) {
      const remoto = normalizarOrcamentoRemoto(idUsuario, item);
      if (!remoto) continue;

      const local = locais.get(remoto.id);
      if (local && !remotoMaisRecente(remoto.dataAtualizacao, local.dataAtualizacao)) {
        continue;
      }

      try {
        await database.runAsync(
          `INSERT INTO ORCAMENTO
            (id_orcamento, id_usuario, id_categoria, mes_referencia, valor_limite,
             percentual_alerta, excluido, data_atualizacao, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), 'sincronizado')
           ON CONFLICT(id_orcamento) DO UPDATE SET
             id_usuario = excluded.id_usuario,
             id_categoria = excluded.id_categoria,
             mes_referencia = excluded.mes_referencia,
             valor_limite = excluded.valor_limite,
             percentual_alerta = excluded.percentual_alerta,
             excluido = excluded.excluido,
             data_atualizacao = excluded.data_atualizacao,
             status_sincronizacao = 'sincronizado'`,
          remoto.id,
          idUsuario,
          remoto.categoriaId,
          remoto.mesReferencia,
          remoto.valorLimite,
          remoto.percentualAlerta,
          remoto.excluido,
          remoto.dataAtualizacao,
        );
        aplicados++;
      } catch (error) {
        falhas++;
        console.error(
          `[SYNC] Não foi possível aplicar o orçamento remoto ${remoto.id}:`,
          error,
        );
      }
    }
  });

  return { aplicados, falhas };
}

async function aplicarAlertasRemotos(
  database: SQLiteDatabase,
  idUsuario: string,
  remotos: Record<string, unknown>[],
): Promise<ResultadoAplicacaoRemota> {
  const locais = await listarLocaisAlertas(database, idUsuario);
  let aplicados = 0;
  let falhas = 0;

  await database.withTransactionAsync(async () => {
    await ensureLocalUser(database, idUsuario);

    for (const item of remotos) {
      const remoto = normalizarAlertaRemoto(idUsuario, item);
      if (!remoto) continue;

      const local = locais.get(remoto.id);
      if (local && !remotoMaisRecente(remoto.dataAtualizacao, local.dataAtualizacao)) {
        continue;
      }

      try {
        await database.runAsync(
          `INSERT INTO ALERTA
            (id_alerta, id_orcamento, nivel, data_hora, percentual_atingido, mensagem, lido,
             data_atualizacao, status_sincronizacao)
           VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), 'sincronizado')
           ON CONFLICT(id_alerta) DO UPDATE SET
             id_orcamento = excluded.id_orcamento,
             nivel = excluded.nivel,
             data_hora = excluded.data_hora,
             percentual_atingido = excluded.percentual_atingido,
             mensagem = excluded.mensagem,
             lido = excluded.lido,
             data_atualizacao = excluded.data_atualizacao,
             status_sincronizacao = 'sincronizado'`,
          remoto.id,
          remoto.orcamentoId,
          remoto.nivel,
          remoto.dataHora,
          remoto.percentualAtingido,
          remoto.mensagem,
          remoto.lido,
          remoto.dataAtualizacao,
        );
        aplicados++;
      } catch (error) {
        falhas++;
        console.error(
          `[SYNC] Não foi possível aplicar o alerta remoto ${remoto.id}:`,
          error,
        );
      }
    }
  });

  return { aplicados, falhas };
}

const entidadeLancamentos: EntidadeSincronizavel = {
  chave: 'lancamentos',
  colecao: 'lancamentos',

  async listarPendentes(idUsuario) {
    return runDatabaseOperation(async (database) => {
      const rows = await database.getAllAsync<LancamentoRemoto>(
        `SELECT id_lancamento, id_usuario, id_categoria, tipo, valor, data, descricao,
                data_criacao, data_atualizacao, excluido
         FROM LANCAMENTO
         WHERE id_usuario = ? AND status_sincronizacao <> 'sincronizado'
         ORDER BY data_atualizacao ASC`,
        idUsuario,
      );

      return rows.map((row) => ({
        id: row.id_lancamento,
        dados: row,
        excluido: row.excluido === 1,
        dataAtualizacao: row.data_atualizacao ?? '',
      }));
    });
  },

  async marcarSincronizados(idUsuario, enviados) {
    return runDatabaseOperation(async (database) => {
      let total = 0;

      for (const { id, dataAtualizacao } of enviados) {
        const result = await database.runAsync(
          `UPDATE LANCAMENTO SET status_sincronizacao = 'sincronizado'
           WHERE id_lancamento = ? AND id_usuario = ? AND data_atualizacao = ?`,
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
    return runDatabaseOperation(async (database) => {
      let total = 0;

      for (const id of ids) {
        const result = await database.runAsync(
          `UPDATE LANCAMENTO SET status_sincronizacao = 'erro'
           WHERE id_lancamento = ? AND id_usuario = ? AND status_sincronizacao <> 'sincronizado'`,
          id,
          idUsuario,
        );
        total += result.changes;
      }

      return total;
    });
  },

  paraRemoto(idUsuario, registro) {
    const dados = registro.dados as LancamentoRemoto;

    return {
      id_lancamento: dados.id_lancamento,
      id_usuario: idUsuario,
      id_categoria: dados.id_categoria,
      tipo: dados.tipo,
      valor: dados.valor,
      data: dados.data,
      descricao: dados.descricao,
      data_criacao: dados.data_criacao,
      data_atualizacao: dados.data_atualizacao,
      excluido: dados.excluido,
    };
  },

  async aplicarRemotos(idUsuario, remotos) {
    return runDatabaseOperation((database) =>
      aplicarLancamentosRemotos(database, idUsuario, remotos),
    );
  },
};

const entidadeCategorias: EntidadeSincronizavel = {
  chave: 'categorias',
  colecao: 'categorias',

  async listarPendentes(idUsuario) {
    const pendentes = await categoriaRepository.listarPendentes(idUsuario);
    return pendentes as unknown as RegistroPendente<unknown>[];
  },

  marcarSincronizados(idUsuario, enviados) {
    return categoriaRepository.marcarSincronizados(idUsuario, enviados);
  },

  marcarComErro(idUsuario, ids) {
    return categoriaRepository.marcarComErro(idUsuario, ids);
  },

  paraRemoto(idUsuario, registro) {
    const dados = registro.dados as Categoria;

    return {
      id_categoria: dados.id,
      id_usuario: idUsuario,
      nome: dados.nome,
      tipo: dados.tipo,
      cor: dados.cor,
      icone: dados.icone,
      padrao: dados.padrao ? 1 : 0,
      excluido: dados.excluido ? 1 : 0,
      data_atualizacao: registro.dataAtualizacao,
    };
  },

  async aplicarRemotos(idUsuario, remotos) {
    return runDatabaseOperation((database) =>
      aplicarCategoriasRemotas(database, idUsuario, remotos),
    );
  },
};

const entidadeOrcamentos: EntidadeSincronizavel = {
  chave: 'orcamentos',
  colecao: 'orcamentos',

  async listarPendentes(idUsuario) {
    const pendentes = await orcamentoRepository.listarPendentes(idUsuario);
    return pendentes as unknown as RegistroPendente<unknown>[];
  },

  marcarSincronizados(idUsuario, enviados) {
    return orcamentoRepository.marcarSincronizados(idUsuario, enviados);
  },

  marcarComErro(idUsuario, ids) {
    return orcamentoRepository.marcarComErro(idUsuario, ids);
  },

  paraRemoto(idUsuario, registro) {
    const dados = registro.dados as Orcamento;

    return {
      id_orcamento: dados.id,
      id_usuario: idUsuario,
      id_categoria: dados.categoriaId,
      mes_referencia: dados.mesReferencia,
      valor_limite: dados.valorLimite,
      percentual_alerta: dados.percentualAlerta,
      excluido: dados.excluido ? 1 : 0,
      data_atualizacao: registro.dataAtualizacao,
    };
  },

  async aplicarRemotos(idUsuario, remotos) {
    return runDatabaseOperation((database) =>
      aplicarOrcamentosRemotos(database, idUsuario, remotos),
    );
  },
};

const entidadeAlertas: EntidadeSincronizavel = {
  chave: 'alertas',
  colecao: 'alertas',

  async listarPendentes(idUsuario) {
    const pendentes = await alertaRepository.listarPendentes(idUsuario);
    return pendentes as unknown as RegistroPendente<unknown>[];
  },

  marcarSincronizados(idUsuario, enviados) {
    return alertaRepository.marcarSincronizados(idUsuario, enviados);
  },

  marcarComErro(idUsuario, ids) {
    return alertaRepository.marcarComErro(idUsuario, ids);
  },

  paraRemoto(idUsuario, registro) {
    const dados = registro.dados as Alerta;

    return {
      id_alerta: dados.id,
      id_usuario: idUsuario,
      id_orcamento: dados.orcamentoId,
      nivel: dados.nivel,
      data_hora: dados.dataHora,
      percentual_atingido: dados.percentualAtingido,
      mensagem: dados.mensagem,
      lido: dados.lido ? 1 : 0,
      data_atualizacao: registro.dataAtualizacao,
    };
  },

  async aplicarRemotos(idUsuario, remotos) {
    return runDatabaseOperation((database) =>
      aplicarAlertasRemotos(database, idUsuario, remotos),
    );
  },
};

/**
 * A ordem importa: categorias precisam existir antes dos lançamentos e
 * orçamentos, e os orçamentos antes dos alertas.
 */
export const ENTIDADES_SINCRONIZAVEIS: EntidadeSincronizavel[] = [
  entidadeCategorias,
  entidadeOrcamentos,
  entidadeLancamentos,
  entidadeAlertas,
];

export async function contarPendentes(idUsuario: string): Promise<number> {
  const listas = await Promise.all(
    ENTIDADES_SINCRONIZAVEIS.map((entidade) =>
      entidade.listarPendentes(idUsuario),
    ),
  );

  return listas.reduce((total, lista) => total + lista.length, 0);
}
