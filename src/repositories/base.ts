import 'react-native-get-random-values';

export type Listener = () => void;

export interface Observavel {
  observar(listener: Listener): () => void;
}

export class NaoEncontradoError extends Error {
  constructor(entidade: string, id: string) {
    super(`${entidade} ${id} não encontrado(a).`);
    this.name = 'NaoEncontradoError';
  }
}

export function criarNotificador(): Observavel & { notificar: () => void } {
  const listeners = new Set<Listener>();
  return {
    observar(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notificar() {
      listeners.forEach((listener) => listener());
    },
  };
}

export function exigirUsuario(idUsuario: string): void {
  if (!idUsuario.trim()) {
    throw new Error('É necessário estar autenticado para acessar os dados.');
  }
}

export function agora(): string {
  return new Date().toISOString();
}
