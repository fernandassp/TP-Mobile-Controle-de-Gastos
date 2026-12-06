import { useEffect } from 'react';

import { useAuth } from '../../../context/AuthContext';
import { alertaRepository } from '../../../repositories/alertaRepository';
import { categoriaRepository } from '../../../repositories/categoriaRepository';
import { lancamentoRepository } from '../../../repositories/lancamentoRepository';
import { orcamentoRepository } from '../../../repositories/orcamentoRepository';
import { requestSync, startSyncManager } from '../services/syncManager';

export function SyncManager() {
  const { user, loading } = useAuth();
  const userId = user?.uid;

  useEffect(() => {
    if (loading || !userId) {
      return;
    }

    return startSyncManager(userId);
  }, [loading, userId]);

  useEffect(() => {
    if (loading || !userId) {
      return;
    }

    // Qualquer criação, edição ou exclusão local entra na fila de pendências
    // dos repositórios e agenda um envio curto para o Firestore.
    const cancelamentos = [
      lancamentoRepository.observar(() => requestSync()),
      categoriaRepository.observar(() => requestSync()),
      orcamentoRepository.observar(() => requestSync()),
      alertaRepository.observar(() => requestSync()),
    ];

    return () => {
      cancelamentos.forEach((cancelar) => cancelar());
    };
  }, [loading, userId]);

  return null;
}
