import { useCallback, useEffect, useMemo } from 'react';
import { useToast } from '../components';
import { useAuth } from '../context/AuthContext';
import { categoriaRepository } from '../repositories/categoriaRepository';
import { lancamentoRepository } from '../repositories/lancamentoRepository';
import type { Observavel } from '../repositories/memory';
import type { Categoria, Lancamento } from '../types';
import { useObservado } from './useObservado';

interface UseLancamentosResult {
  lancamentos: Lancamento[];
  categorias: Categoria[];
  loading: boolean;
}

export function useLancamentos(): UseLancamentosResult {
  const { user } = useAuth();
  const toast = useToast();
  const userId = user?.uid;

  const fonteCombinada = useMemo<Observavel>(
    () => ({
      observar(listener) {
        const unsubLanc = lancamentoRepository.observar(listener);
        const unsubCat = categoriaRepository.observar(listener);
        return () => {
          unsubLanc();
          unsubCat();
        };
      },
    }),
    [],
  );

  const carregarDados = useCallback(async () => {
    const [listaLancamentos, listaCategorias] = await Promise.all([
      userId ? lancamentoRepository.listar(userId) : Promise.resolve([]),
      categoriaRepository.listar(),
    ]);
    return {
      lancamentos: listaLancamentos,
      categorias: listaCategorias.filter((c) => !c.excluido),
    };
  }, [userId]);

  const { dados, loading, error } = useObservado(fonteCombinada, carregarDados, {
    lancamentos: [],
    categorias: [],
  });

  useEffect(() => {
    if (error) toast.error(error.message);
  }, [error, toast]);

  return {
    lancamentos: dados.lancamentos,
    categorias: dados.categorias,
    loading,
  };
}