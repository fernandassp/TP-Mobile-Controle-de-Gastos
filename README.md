# App de Controle de Gastos

Aplicativo mobile de controle de gastos pessoais, desenvolvido como trabalho da disciplina de Desenvolvimento Mobile da PUC Minas.

Permite registrar receitas e despesas, organizar por categorias, definir orçamentos mensais e receber alertas ao se aproximar do limite.

## Tecnologias

- [Expo](https://expo.dev) SDK 58 com [Expo Router](https://docs.expo.dev/router/introduction/) (rotas em `src/app/`)
- React Native e TypeScript
- SQLite (`expo-sqlite` com SQLCipher) para armazenamento local e Firebase (Authentication e Cloud Firestore) para sincronização

> Estado atual: os lançamentos são persistidos no SQLite criptografado e vinculados ao UID do Firebase. Categorias, orçamentos e alertas ainda ficam em memória.

## Persistência local

- O schema completo e o seed estão em `database/`; as migrations versionadas executadas pelo app ficam em `src/database/`.
- A chave SQLCipher é criada no primeiro acesso e armazenada no SecureStore do sistema.
- Cada operação do repositório de lançamentos recebe o UID autenticado; as consultas e alterações são sempre limitadas a esse usuário.
- Repositórios que usarem SQLite devem executar operações com `runDatabaseOperation` e criar a linha local do usuário com `ensureLocalUser`.
- SQLCipher exige uma development build nativa; o armazenamento de lançamentos não funciona no Expo Go nem na versão web.
- Ao alterar a configuração do plugin `expo-sqlite`, gere/instale novamente a development build.

## Pré-requisitos

- [Node.js](https://nodejs.org) 22 (a versão está no arquivo `.nvmrc`)
- [Git](https://git-scm.com)
- Para testar no celular: uma development build do app com suporte a SQLCipher
- Opcional: [Docker](https://www.docker.com) para rodar a versão web sem instalar o Node

Se você usa o [nvm](https://github.com/nvm-sh/nvm) (ou o [nvm-windows](https://github.com/coreybutler/nvm-windows)), selecione a versão certa do Node com:

```bash
nvm use
```

No nvm-windows, use `nvm install 22` e `nvm use 22`.

## Como rodar

1. Clone o repositório e entre na pasta:

   ```bash
   git clone https://github.com/fernandassp/TP-Mobile-Controle-de-Gastos.git
   cd TP-Mobile-Controle-de-Gastos
   ```

2. Instale as dependências:

   ```bash
   npm install
   ```

3. Inicie o servidor de desenvolvimento:

   ```bash
   npx expo start
   ```

4. Gere e instale a development build nativa:

   ```bash
   npx expo run:android
   # ou, no macOS:
   npx expo run:ios
   ```

5. Inicie o servidor e abra o app de desenvolvimento instalado:

   ```bash
   npx expo start
   ```

   Para instalar diretamente em um celular conectado, acrescente `--device` ao comando de build. O Expo Go não inclui a configuração SQLCipher exigida pelo app. A versão web pode ser usada para visualizar a interface, mas não salva lançamentos localmente.

Se o app não abrir depois de trocar de branch ou atualizar dependências, limpe o cache:

```bash
npx expo start -c
```

## Versão web com Docker

Para ver a versão web sem instalar o Node (por exemplo, em uma apresentação):

```bash
docker build -t controle-gastos .
docker run -p 3000:3000 controle-gastos
```

Depois acesse <http://localhost:3000>.

O Docker serve apenas a versão web. Para desenvolver, use o passo a passo de [Como rodar](#como-rodar).

## Comandos úteis

| Comando | O que faz |
|---|---|
| `npx expo start` | Inicia o servidor de desenvolvimento |
| `npx tsc --noEmit` | Verifica os tipos (TypeScript) |
| `npx expo lint` | Roda o lint do projeto |
| `npm test` | Executa os testes automatizados dos repositórios |
| `npx expo install <pacote>` | Instala um pacote na versão compatível com o SDK. Use no lugar de `npm install <pacote>` |
| `npx expo-doctor` | Verifica problemas de configuração e de versões das dependências |
| `npx expo run:android` | Gera e instala a development build Android com SQLCipher |

Antes de abrir um pull request, rode o typecheck e o lint.

## Estrutura de pastas

```
src/
├── app/            Rotas (cada arquivo é uma tela; _layout.tsx define a navegação)
│   └── orcamentos/ Aba Orçamentos (lista e alertas)
├── components/     Componentes reutilizáveis (botões, inputs, toast, estados vazios)
├── constants/      Categorias padrão, dados de exemplo e constantes de tema
├── features/       Regras e componentes de cada funcionalidade
├── hooks/          Hooks de acesso aos dados usados pelas telas
├── repositories/   Leitura e escrita dos dados
├── screens/        Telas
├── theme/          Cores, fontes e espaçamentos
├── types/          Tipos das entidades
└── utils/          Funções auxiliares (formatação de valores e datas)
```

A documentação do projeto (requisitos, arquitetura e modelo de dados) fica na pasta `Docs/`, fora deste repositório.

## Problemas comuns

- **O Expo Go diz que o projeto é incompatível:** atualize o Expo Go para uma versão que suporte o SDK 58.
- **O celular não encontra o servidor:** confira se está na mesma rede Wi-Fi ou use `npx expo start --tunnel`.
- **O VS Code mostra erros de tipo que o `npx tsc --noEmit` não mostra:** rode `npm install` e depois o comando "TypeScript: Restart TS Server" (`Ctrl+Shift+P`).

## Equipe

- Ana Giulia Ferreira de Abreu
- Fernanda Soares Santos Paiva
- Gabriela de Souza Konig
- Miguel Oliveira Faria
- Sther Marinho Brito
