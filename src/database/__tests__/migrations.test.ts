import { describe, expect, test } from '@jest/globals';
import { migrateDatabase } from '../migrations';
import { criarSqliteVazio } from './bancoDeTeste';

describe('migrateDatabase', () => {
  test('migra um banco da versão 1 para a 2 preservando orçamentos e alertas', async () => {
    const { sqlite, banco } = criarSqliteVazio();
    await migrateDatabase(banco, 1);

    sqlite.exec(`
      INSERT INTO USUARIO (id_usuario) VALUES ('usuario-1');
      INSERT INTO ORCAMENTO (id_orcamento, id_usuario, id_categoria, mes_referencia, valor_limite, percentual_alerta, excluido)
        VALUES ('o1', 'usuario-1', 'alimentacao', '2026-12', 100, 80, 0);
      INSERT INTO ALERTA (id_alerta, id_orcamento, percentual_atingido, mensagem)
        VALUES ('a1', 'o1', 85, 'perto'), ('a2', 'o1', 120, 'estourou');
    `);

    await migrateDatabase(banco);

    expect(sqlite.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
    expect(sqlite.prepare('SELECT id_orcamento, data_atualizacao FROM ORCAMENTO').all()).toEqual([
      { id_orcamento: 'o1', data_atualizacao: expect.any(String) },
    ]);
    expect(sqlite.prepare('SELECT id_alerta, nivel FROM ALERTA ORDER BY id_alerta').all()).toEqual([
      { id_alerta: 'a1', nivel: 'alerta' },
      { id_alerta: 'a2', nivel: 'limite' },
    ]);
    expect(
      sqlite.prepare('SELECT COUNT(*) AS total FROM CATEGORIA WHERE data_atualizacao IS NULL').get(),
    ).toEqual({ total: 0 });
    sqlite.close();
  });

  test('cria um banco novo direto na versão atual, com as categorias padrão', async () => {
    const { sqlite, banco } = criarSqliteVazio();

    await migrateDatabase(banco);
    await migrateDatabase(banco);

    expect(sqlite.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 });
    expect(sqlite.prepare('SELECT COUNT(*) AS total FROM CATEGORIA WHERE padrao = 1').get()).toEqual({ total: 10 });
    sqlite.close();
  });
});
