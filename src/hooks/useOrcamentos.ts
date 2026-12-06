import { useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { temErros } from '../features/categorias/rules';
import {
  calcularUso,
  gastoDaCategoriaNoMes,
  validarOrcamento,
  type ErrosOrcamento,
  type UsoOrcamento,
} from '../features/orcamentos/rules';
import { orcamentoRepository, type DadosOrcamento } from '../repositories/orcamentoRepository';
import type { Categoria, MesReferencia, Orcamento } from '../types';
import { useCategorias } from './useCategorias';
import { useLancamentos } from './useLancamentos';
import { useObservado } from './useObservado';

export interface OrcamentoDetalhado {
  orcamento: Orcamento;
  categoria: Categoria | undefined;
  uso: UsoOrcamento;
}

interface UseOrcamentosResult {
  itens: OrcamentoDetalhado[];
  totalLimite: number;
  totalGasto: number;
  loading: boolean;
  salvar: (dados: DadosOrcamento, id?: string) => Promise<ErrosOrcamento>;
  excluir: (id: string) => Promise<void>;
}

export function useOrcamentos(mes: MesReferencia): UseOrcamentosResult {
  const { user } = useAuth();
  const userId = user?.uid;
  const { lancamentos } = useLancamentos();
  const { categoriasPorId } = useCategorias();

  const carregar = useCallback(
    () => (userId ? orcamentoRepository.listar(userId, mes) : Promise.resolve([] as Orcamento[])),
    [userId, mes],
  );
  const { dados: orcamentos, loading } = useObservado(orcamentoRepository, carregar, [] as Orcamento[]);

  const itens = useMemo(
    () =>
      orcamentos
        .map((o) => ({
          orcamento: o,
          categoria: categoriasPorId.get(o.categoriaId),
          uso: calcularUso(o, gastoDaCategoriaNoMes(lancamentos, o.categoriaId, o.mesReferencia)),
        }))
        .sort((a, b) => b.uso.percentual - a.uso.percentual),
    [orcamentos, categoriasPorId, lancamentos],
  );

  const totalLimite = itens.reduce((s, i) => s + i.orcamento.valorLimite, 0);
  const totalGasto = itens.reduce((s, i) => s + i.uso.gasto, 0);

  const salvar = useCallback(
    async (dados: DadosOrcamento, id?: string) => {
      if (!userId) throw new Error('É necessário estar autenticado.');
      const doMes =
        dados.mesReferencia === mes ? orcamentos : await orcamentoRepository.listar(userId, dados.mesReferencia);
      const erros = validarOrcamento(dados, categoriasPorId.get(dados.categoriaId), doMes, id);
      if (temErros(erros)) return erros;
      if (id) await orcamentoRepository.atualizar(userId, id, dados);
      else await orcamentoRepository.criar(userId, dados);
      return {};
    },
    [userId, mes, orcamentos, categoriasPorId],
  );

  const excluir = useCallback(
    async (id: string) => {
      if (!userId) throw new Error('É necessário estar autenticado.');
      await orcamentoRepository.excluir(userId, id);
    },
    [userId],
  );

  return { itens, totalLimite, totalGasto, loading, salvar, excluir };
}
