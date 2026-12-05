import { useEffect, useState } from 'react';
import type { Observavel } from '../repositories/memory';

export function useObservado<T>(fonte: Observavel, carregar: () => Promise<T>, inicial: T) {
  const [dados, setDados] = useState<T>(inicial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let ativo = true;
    const recarregar = () => {
      void carregar()
        .then((d) => {
          if (!ativo) return;
          setDados(d);
          setError(null);
          setLoading(false);
        })
        .catch((cause: unknown) => {
          if (!ativo) return;
          setError(cause instanceof Error ? cause : new Error('Não foi possível carregar os dados locais.'));
          setLoading(false);
        });
    };
    recarregar();
    const parar = fonte.observar(recarregar);
    return () => {
      ativo = false;
      parar();
    };
  }, [fonte, carregar]);

  return { dados, loading, error };
}
