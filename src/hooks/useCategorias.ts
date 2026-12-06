import { useCallback, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { podeEditar, temErros, validarCategoria, type ErrosCategoria } from '../features/categorias/rules';
import { categoriaRepository, type DadosCategoria } from '../repositories/categoriaRepository';
import type { Categoria } from '../types';
import { useObservado } from './useObservado';

interface UseCategoriasResult {
  categorias: Categoria[];
  categoriasPorId: Map<string, Categoria>;
  loading: boolean;
  salvar: (dados: DadosCategoria, id?: string) => Promise<ErrosCategoria>;
  excluir: (id: string) => Promise<void>;
}

function exigirLogin(userId: string | undefined): string {
  if (!userId) throw new Error('É necessário estar autenticado.');
  return userId;
}

export function useCategorias(): UseCategoriasResult {
  const { user } = useAuth();
  const userId = user?.uid;

  const carregar = useCallback(
    () => (userId ? categoriaRepository.listar(userId) : Promise.resolve([] as Categoria[])),
    [userId],
  );
  const { dados: categorias, loading } = useObservado(categoriaRepository, carregar, [] as Categoria[]);
  const categoriasPorId = useMemo(() => new Map(categorias.map((c) => [c.id, c])), [categorias]);

  const salvar = useCallback(
    async (dados: DadosCategoria, id?: string) => {
      const erros = validarCategoria(dados, categorias, id);
      if (temErros(erros)) return erros;
      const uid = exigirLogin(userId);
      if (id) {
        const atual = categoriasPorId.get(id);
        if (!atual || !podeEditar(atual)) throw new Error('Esta categoria não pode ser editada.');
        await categoriaRepository.atualizar(uid, id, dados);
      } else {
        await categoriaRepository.criar(uid, dados);
      }
      return {};
    },
    [categorias, categoriasPorId, userId],
  );

  const excluir = useCallback(
    async (id: string) => {
      await categoriaRepository.excluir(exigirLogin(userId), id);
    },
    [userId],
  );

  return { categorias, categoriasPorId, loading, salvar, excluir };
}
