export type StatusSincronizacao = 'pendente' | 'sincronizado' | 'erro';

export interface RegistroPendente<T> {
  id: string;
  dados: T;
  excluido: boolean;
  dataAtualizacao: string;
}

export interface VersaoEnviada {
  id: string;
  dataAtualizacao: string;
}

export interface RepositorioSincronizavel<T> {
  listarPendentes(idUsuario: string): Promise<RegistroPendente<T>[]>;
  marcarSincronizados(idUsuario: string, enviados: VersaoEnviada[]): Promise<number>;
  marcarComErro(idUsuario: string, ids: string[]): Promise<number>;
}
