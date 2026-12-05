-- Keep these defaults aligned with src/constants/categories.ts.
INSERT OR IGNORE INTO CATEGORIA
    (id_categoria, id_usuario, nome, tipo, cor, icone, padrao, status_sincronizacao)
VALUES
    ('alimentacao', NULL, 'Alimentação', 'despesa', '#195967', 'cart-outline', 1, 'sincronizado'),
    ('transporte', NULL, 'Transporte', 'despesa', '#32AFA7', 'car-outline', 1, 'sincronizado'),
    ('lazer', NULL, 'Lazer', 'despesa', '#72D0C4', 'musical-notes-outline', 1, 'sincronizado'),
    ('contas', NULL, 'Contas', 'despesa', '#C9EBE4', 'flash-outline', 1, 'sincronizado'),
    ('moradia', NULL, 'Moradia', 'despesa', '#A9BFBC', 'home-outline', 1, 'sincronizado'),
    ('saude', NULL, 'Saúde', 'despesa', '#EC9A93', 'heart-outline', 1, 'sincronizado'),
    ('educacao', NULL, 'Educação', 'despesa', '#E4C078', 'book-outline', 1, 'sincronizado'),
    ('pets', NULL, 'Pets', 'despesa', '#91B99C', 'paw-outline', 1, 'sincronizado'),
    ('salario', NULL, 'Salário', 'receita', '#3D7457', 'briefcase-outline', 1, 'sincronizado'),
    ('renda-extra', NULL, 'Renda extra', 'receita', '#3D7457', 'wallet-outline', 1, 'sincronizado');
