import { useCallback, useEffect, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { avaliarAlertas, tituloDoAlerta } from '../features/alertas/rules';
import { alertaRepository } from '../repositories/alertaRepository';
import { orcamentoRepository } from '../repositories/orcamentoRepository';
import type { Alerta, Categoria, Orcamento } from '../types';
import { useCategorias } from './useCategorias';
import { useLancamentos } from './useLancamentos';
import { useObservado } from './useObservado';

export interface AlertaDetalhado {
  alerta: Alerta;
  titulo: string;
  orcamento: Orcamento;
  categoria: Categoria | undefined;
}

interface UseAlertasResult {
  itens: AlertaDetalhado[];
  naoLidos: number;
  ultimoNaoLido: AlertaDetalhado | undefined;
  loading: boolean;
  marcarComoLido: (id: string) => Promise<void>;
  marcarTodosComoLidos: () => Promise<void>;
}

export function useAlertas(): UseAlertasResult {
  const { user } = useAuth();
  const userId = user?.uid;
  const { lancamentos } = useLancamentos();
  const { categoriasPorId } = useCategorias();

  const carregarOrcamentos = useCallback(
    () => (userId ? orcamentoRepository.listar(userId) : Promise.resolve([] as Orcamento[])),
    [userId],
  );
  const { dados: orcamentos } = useObservado(orcamentoRepository, carregarOrcamentos, [] as Orcamento[]);
  const carregarAlertas = useCallback(
    () => (userId ? alertaRepository.listar(userId) : Promise.resolve([] as Alerta[])),
    [userId],
  );
  const { dados: alertas, loading } = useObservado(alertaRepository, carregarAlertas, [] as Alerta[]);

  useEffect(() => {
    if (!userId || categoriasPorId.size === 0) return;
    for (const dados of avaliarAlertas(orcamentos, lancamentos, categoriasPorId)) {
      alertaRepository.criarSeNaoExistir(userId, dados).catch(() => undefined);
    }
  }, [userId, orcamentos, lancamentos, categoriasPorId]);

  const itens = useMemo(() => {
    const orcamentosPorId = new Map(orcamentos.map((o) => [o.id, o]));
    const lista: AlertaDetalhado[] = [];
    for (const alerta of alertas) {
      const orcamento = orcamentosPorId.get(alerta.orcamentoId);
      if (!orcamento) continue;
      const categoria = categoriasPorId.get(orcamento.categoriaId);
      lista.push({ alerta, orcamento, categoria, titulo: tituloDoAlerta(alerta.nivel, categoria?.nome ?? 'Categoria') });
    }
    return lista;
  }, [alertas, orcamentos, categoriasPorId]);

  const naoLidos = itens.filter((i) => !i.alerta.lido).length;
  const ultimoNaoLido = itens.find((i) => !i.alerta.lido);

  const marcarComoLido = useCallback(
    async (id: string) => {
      if (userId) await alertaRepository.marcarComoLido(userId, id);
    },
    [userId],
  );
  const marcarTodosComoLidos = useCallback(async () => {
    if (userId) await alertaRepository.marcarTodosComoLidos(userId);
  }, [userId]);

  return { itens, naoLidos, ultimoNaoLido, loading, marcarComoLido, marcarTodosComoLidos };
}
