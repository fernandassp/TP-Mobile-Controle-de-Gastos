import type { SQLiteDatabase } from 'expo-sqlite';
import { DEFAULT_CATEGORIES } from '../constants/categories';

const DATABASE_VERSION = 1;

const INITIAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS USUARIO (
  id_usuario TEXT PRIMARY KEY NOT NULL,
  data_cadastro TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS CATEGORIA (
  id_categoria TEXT PRIMARY KEY NOT NULL,
  id_usuario TEXT,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('receita', 'despesa')),
  cor TEXT NOT NULL,
  icone TEXT NOT NULL,
  padrao INTEGER NOT NULL DEFAULT 0 CHECK (padrao IN (0, 1)),
  excluido INTEGER NOT NULL DEFAULT 0 CHECK (excluido IN (0, 1)),
  status_sincronizacao TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status_sincronizacao IN ('pendente', 'sincronizado', 'erro')),
  FOREIGN KEY (id_usuario) REFERENCES USUARIO (id_usuario) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS LANCAMENTO (
  id_lancamento TEXT PRIMARY KEY NOT NULL,
  id_usuario TEXT NOT NULL,
  id_categoria TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('receita', 'despesa')),
  valor REAL NOT NULL CHECK (valor > 0),
  data TEXT NOT NULL,
  descricao TEXT NOT NULL,
  data_criacao TEXT NOT NULL DEFAULT (datetime('now')),
  data_atualizacao TEXT NOT NULL DEFAULT (datetime('now')),
  excluido INTEGER NOT NULL DEFAULT 0 CHECK (excluido IN (0, 1)),
  status_sincronizacao TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status_sincronizacao IN ('pendente', 'sincronizado', 'erro')),
  FOREIGN KEY (id_usuario) REFERENCES USUARIO (id_usuario) ON DELETE CASCADE,
  FOREIGN KEY (id_categoria) REFERENCES CATEGORIA (id_categoria)
);

CREATE TABLE IF NOT EXISTS ORCAMENTO (
  id_orcamento TEXT PRIMARY KEY NOT NULL,
  id_usuario TEXT NOT NULL,
  id_categoria TEXT NOT NULL,
  mes_referencia TEXT NOT NULL,
  valor_limite REAL NOT NULL CHECK (valor_limite > 0),
  percentual_alerta INTEGER NOT NULL DEFAULT 80 CHECK (percentual_alerta IN (50, 70, 80, 90)),
  excluido INTEGER NOT NULL DEFAULT 0 CHECK (excluido IN (0, 1)),
  status_sincronizacao TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status_sincronizacao IN ('pendente', 'sincronizado', 'erro')),
  UNIQUE (id_usuario, id_categoria, mes_referencia),
  FOREIGN KEY (id_usuario) REFERENCES USUARIO (id_usuario) ON DELETE CASCADE,
  FOREIGN KEY (id_categoria) REFERENCES CATEGORIA (id_categoria)
);

CREATE TABLE IF NOT EXISTS ALERTA (
  id_alerta TEXT PRIMARY KEY NOT NULL,
  id_orcamento TEXT NOT NULL,
  data_hora TEXT NOT NULL DEFAULT (datetime('now')),
  percentual_atingido INTEGER NOT NULL,
  mensagem TEXT NOT NULL,
  lido INTEGER NOT NULL DEFAULT 0 CHECK (lido IN (0, 1)),
  status_sincronizacao TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status_sincronizacao IN ('pendente', 'sincronizado', 'erro')),
  FOREIGN KEY (id_orcamento) REFERENCES ORCAMENTO (id_orcamento) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS DISPOSITIVO (
  id_dispositivo TEXT PRIMARY KEY NOT NULL,
  id_usuario TEXT NOT NULL,
  nome TEXT NOT NULL,
  plataforma TEXT NOT NULL,
  versao_so TEXT NOT NULL,
  ultima_sincronizacao TEXT,
  FOREIGN KEY (id_usuario) REFERENCES USUARIO (id_usuario) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS LOG_SINCRONIZACAO (
  id_log TEXT PRIMARY KEY NOT NULL,
  id_dispositivo TEXT NOT NULL,
  data_hora TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL CHECK (status IN ('sucesso', 'parcial', 'falha')),
  qtd_registros INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (id_dispositivo) REFERENCES DISPOSITIVO (id_dispositivo) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lancamento_usuario_data
  ON LANCAMENTO (id_usuario, data DESC);
CREATE INDEX IF NOT EXISTS idx_lancamento_categoria
  ON LANCAMENTO (id_categoria);
CREATE INDEX IF NOT EXISTS idx_lancamento_sync
  ON LANCAMENTO (status_sincronizacao) WHERE status_sincronizacao = 'pendente';
CREATE INDEX IF NOT EXISTS idx_orcamento_usuario_mes
  ON ORCAMENTO (id_usuario, mes_referencia);
CREATE INDEX IF NOT EXISTS idx_categoria_usuario
  ON CATEGORIA (id_usuario);
`;

export async function migrateDatabase(database: SQLiteDatabase): Promise<void> {
  const result = await database.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = result?.user_version ?? 0;

  if (currentVersion > DATABASE_VERSION) {
    throw new Error(`O banco local está na versão ${currentVersion}, superior à suportada pelo aplicativo.`);
  }

  if (currentVersion === DATABASE_VERSION) return;

  await database.withTransactionAsync(async () => {
    await database.execAsync(INITIAL_SCHEMA);

    for (const category of DEFAULT_CATEGORIES) {
      await database.runAsync(
        `INSERT OR IGNORE INTO CATEGORIA
          (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, status_sincronizacao)
         VALUES (?, NULL, ?, ?, ?, ?, 1, 'sincronizado')`,
        category.id,
        category.nome,
        category.tipo,
        category.cor,
        category.icone,
      );
    }

    await database.execAsync(`PRAGMA user_version = ${DATABASE_VERSION}`);
  });
}
