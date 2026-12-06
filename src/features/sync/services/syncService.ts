import { collection, doc, getDocs, runTransaction } from 'firebase/firestore';

import { auth, db } from '../../../config/firebase';
import { runDatabaseOperation } from '../../../database';
import { registerDevice } from './deviceService';
import { getNetworkStatus } from './networkMonitor';
import {
  contarPendentes,
  ENTIDADES_SINCRONIZAVEIS,
  remotoMaisRecente,
  type EntidadeSincronizavel,
} from './syncEntities';
import {
  setLastSyncAt,
  setPendingCount,
  setSyncStatus,
} from './syncStatusStore';
import type { RegistroPendente } from '../../../repositories/sincronizacao';

export type SyncResult = {
  /** Registros locais enviados ao Firestore. */
  enviados: number;
  /** Registros baixados de outros dispositivos. */
  recebidos: number;
  /** Conflitos em que a versão remota era mais recente e venceu. */
  conflitos: number;
  /** Falhas de envio, download ou aplicação local. */
  falhas: number;
  /** Total de registros que continuam pendentes ao final. */
  pendentes: number;
};

type LogStatus = 'sucesso' | 'parcial' | 'falha';

type ResultadoEnvio =
  | { tipo: 'enviado' }
  | { tipo: 'conflito'; remoto: Record<string, unknown> };

export async function checkSyncAvailability(): Promise<boolean> {
  const network = await getNetworkStatus();

  const isOnline =
    network.isConnected &&
    network.isInternetReachable !== false;

  if (!isOnline) {
    setSyncStatus('offline');
    return false;
  }

  return true;
}

export async function startSync(): Promise<boolean> {
  const canSync = await checkSyncAvailability();

  if (!canSync) {
    return false;
  }

  setSyncStatus('syncing');
  return true;
}

export function finishSync(): void {
  setSyncStatus('synced');
}

export function failSync(): void {
  setSyncStatus('error');
}

async function registrarLog(
  deviceId: string,
  status: LogStatus,
  quantidade: number,
): Promise<void> {
  const agora = new Date().toISOString();

  await runDatabaseOperation(async (database) => {
    await database.withTransactionAsync(async () => {
      await database.runAsync(
        `INSERT INTO LOG_SINCRONIZACAO
          (id_log, id_dispositivo, data_hora, status, qtd_registros)
         VALUES (?, ?, ?, ?, ?)`,
        `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        deviceId,
        agora,
        status,
        quantidade,
      );

      await database.runAsync(
        `UPDATE DISPOSITIVO
         SET ultima_sincronizacao = ?
         WHERE id_dispositivo = ?`,
        agora,
        deviceId,
      );
    });
  });
}

async function enviarRegistro(
  idUsuario: string,
  entidade: EntidadeSincronizavel,
  registro: RegistroPendente<unknown>,
): Promise<ResultadoEnvio> {
  const referencia = doc(
    db,
    'users',
    idUsuario,
    entidade.colecao,
    registro.id,
  );
  const payload = entidade.paraRemoto(idUsuario, registro);

  return runTransaction<ResultadoEnvio>(db, async (transaction) => {
    const atual = await transaction.get(referencia);

    if (atual.exists()) {
      const remoto = atual.data() as Record<string, unknown>;

      if (remotoMaisRecente(remoto.data_atualizacao, registro.dataAtualizacao)) {
        return { tipo: 'conflito', remoto };
      }
    }

    transaction.set(referencia, payload);
    return { tipo: 'enviado' };
  });
}

/**
 * Busca os dados de outros dispositivos e aplica somente as versões mais
 * recentes. A ordem das entidades garante que categorias cheguem antes dos
 * lançamentos e orçamentos, e estes antes dos alertas.
 */
async function baixarDadosRemotos(
  idUsuario: string,
): Promise<{ recebidos: number; falhas: number }> {
  let recebidos = 0;
  let falhas = 0;

  for (const entidade of ENTIDADES_SINCRONIZAVEIS) {
    try {
      const snapshot = await getDocs(
        collection(db, 'users', idUsuario, entidade.colecao),
      );

      if (snapshot.empty) continue;

      const remotos = snapshot.docs.map((item) => ({
        id: item.id,
        ...(item.data() as Record<string, unknown>),
      }));

      const resultado = await entidade.aplicarRemotos(idUsuario, remotos);
      recebidos += resultado.aplicados;
      falhas += resultado.falhas;
    } catch (error) {
      falhas++;
      console.error(
        `[SYNC] Erro ao baixar ${entidade.colecao} do Firestore:`,
        error,
      );
    }
  }

  return { recebidos, falhas };
}

async function enviarPendentes(
  idUsuario: string,
  result: SyncResult,
): Promise<void> {
  for (const entidade of ENTIDADES_SINCRONIZAVEIS) {
    const pendentes = await entidade.listarPendentes(idUsuario);
    const enviados: { id: string; dataAtualizacao: string }[] = [];
    const erros: string[] = [];

    for (const registro of pendentes) {
      if (auth.currentUser?.uid !== idUsuario) {
        throw new Error('A sessão do usuário foi alterada.');
      }

      try {
        const resultado = await enviarRegistro(idUsuario, entidade, registro);

        if (resultado.tipo === 'conflito') {
          const aplicado = await entidade.aplicarRemotos(idUsuario, [
            resultado.remoto,
          ]);

          if (aplicado.aplicados === 0) {
            throw new Error(
              'A versão remota não pôde ser aplicada neste dispositivo.',
            );
          }

          result.conflitos++;
        } else {
          enviados.push({
            id: registro.id,
            dataAtualizacao: registro.dataAtualizacao,
          });
          result.enviados++;
        }
      } catch (error) {
        erros.push(registro.id);
        result.falhas++;
        console.error(
          `[SYNC] Erro ao sincronizar ${entidade.colecao}/${registro.id}:`,
          error,
        );
      }
    }

    if (enviados.length > 0) {
      await entidade.marcarSincronizados(idUsuario, enviados);
    }

    if (erros.length > 0) {
      await entidade.marcarComErro(idUsuario, erros);
    }
  }
}

async function atualizarPendentes(idUsuario: string): Promise<number> {
  const total = await contarPendentes(idUsuario);
  setPendingCount(total);
  return total;
}

export async function refreshPendingCount(): Promise<number> {
  const user = auth.currentUser;

  if (!user) {
    setPendingCount(0);
    return 0;
  }

  try {
    return await atualizarPendentes(user.uid);
  } catch (error) {
    console.error('[SYNC] Erro ao contar registros pendentes:', error);
    return 0;
  }
}

/**
 * Sincronização bidirecional:
 * 1. baixa e aplica dados mais recentes dos outros dispositivos;
 * 2. envia a fila local de pendências, resolvendo conflitos por data;
 * 3. atualiza o status e registra o log da execução.
 */
export async function syncPendingData(): Promise<SyncResult> {
  const result: SyncResult = {
    enviados: 0,
    recebidos: 0,
    conflitos: 0,
    falhas: 0,
    pendentes: 0,
  };

  const canSync = await startSync();

  if (!canSync) {
    const user = auth.currentUser;

    if (user) {
      try {
        result.pendentes = await atualizarPendentes(user.uid);
      } catch {
        result.pendentes = 0;
      }
    }

    return result;
  }

  let deviceId: string | null = null;

  try {
    const user = auth.currentUser;

    if (!user) {
      throw new Error('É necessário estar autenticado para sincronizar.');
    }

    const userId = user.uid;

    // Garante que o dispositivo exista antes de registrar o log.
    const device = await registerDevice(userId);
    deviceId = device.id;

    const download = await baixarDadosRemotos(userId);
    result.recebidos = download.recebidos;
    result.falhas += download.falhas;

    await enviarPendentes(userId, result);

    result.pendentes = await atualizarPendentes(userId);

    let logStatus: LogStatus;

    if (result.falhas === 0 && result.pendentes === 0) {
      logStatus = 'sucesso';
      finishSync();
    } else if (
      result.enviados > 0 ||
      result.recebidos > 0 ||
      result.conflitos > 0
    ) {
      logStatus = 'parcial';
      failSync();
    } else {
      logStatus = 'falha';
      failSync();
    }

    if (logStatus !== 'falha') {
      setLastSyncAt(new Date().toISOString());
    }

    await registrarLog(
      deviceId,
      logStatus,
      result.enviados +
        result.recebidos +
        result.conflitos +
        result.falhas,
    );

    console.log('[SYNC] Resultado final:', result);
    console.log('[SYNC] Log registrado:', logStatus);

    return result;
  } catch (error) {
    failSync();

    if (deviceId) {
      try {
        await registrarLog(
          deviceId,
          'falha',
          result.enviados +
            result.recebidos +
            result.conflitos +
            result.falhas,
        );
      } catch (logError) {
        console.error('[SYNC] Erro ao registrar log de falha:', logError);
      }
    }

    const user = auth.currentUser;

    if (user) {
      try {
        result.pendentes = await atualizarPendentes(user.uid);
      } catch {
        result.pendentes = 0;
      }
    }

    throw error;
  }
}

/**
 * Mantido para compatibilidade com o nome usado pela interface e pelos testes
 * anteriores. A sincronização agora cobre todas as entidades.
 */
export function syncPendingLaunches(): Promise<SyncResult> {
  return syncPendingData();
}
