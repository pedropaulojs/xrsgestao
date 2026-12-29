# Controle Financeiro XRS — Cloudflare Pages + Supabase

Migração do app Google Apps Script (v17.5) para um site estático (HTML/CSS/JS) com banco e login no Supabase.

## Estrutura de pastas

```
/                      <- raiz do repositório GitHub (Cloudflare Pages publica esta pasta)
├── index.html         <- telas (sem scriptlets <?= ?>)
├── style.css          <- estilos (antes Estilo.html)
├── script.js          <- lógica da tela + camada Supabase (antes App.html + Code.gs)
├── config.js          <- SUPABASE_URL e SUPABASE_ANON_KEY (chave pública)
├── README.md
├── TESTES.md          <- lista de testes
└── supabase/
    ├── 01_schema.sql          <- tabelas, chaves, relações, triggers, RPCs
    ├── 02_rls.sql             <- políticas RLS e permissões mínimas
    ├── 03_importacao_csv.sql  <- tabelas de passagem + conversão dos CSVs
    ├── 04_storage.sql         <- bucket privado de anexos
    ├── 05_faturamento_saida_colunas.sql  <- só se você já criou o banco com a versão anterior do 01
    └── 06_controle_faturamento.sql       <- aba nova "Controle de Faturamento" (rode uma vez)
```

A pasta `supabase/` pode ficar no repositório (não contém segredos) ou fora dele.

## 1. Criar o projeto no Supabase

1. Crie um projeto em supabase.com.
2. Em **SQL Editor**, rode **nesta ordem**: `01_schema.sql`, `02_rls.sql`, `04_storage.sql`, `03_importacao_csv.sql`. Rode também o `06_controle_faturamento.sql` (aba "Controle de Faturamento"). Se o banco já foi criado com a versão anterior do `01_schema.sql`, rode também o `05_faturamento_saida_colunas.sql` e execute o `03_importacao_csv.sql` de novo (ele pode ser repetido sem erro).
3. Em **Authentication > Providers > Email** deixe e-mail/senha ligado. Em **Authentication > URL Configuration** coloque a URL do seu site no Cloudflare em *Site URL* e em *Redirect URLs* (necessário para confirmação de e-mail e recuperação de senha).
4. Em **Project Settings > API** copie a *Project URL* e a chave **anon / publishable** para o `config.js`. Nunca use a `service_role` no front-end.

### Primeiro acesso e perfis

- A **primeira conta criada** vira `admin` automaticamente. Crie a sua primeiro.
- As demais contas entram como `pendente` (sem acesso a nada) até um administrador liberar em **Configurações > Acesso**.
- Perfis: `admin` (tudo), `editor` (lança e edita, sem configurações, usuários, log e sem remover/renomear opções), `consulta` (só lê), `pendente` e `bloqueado` (nada).
- Depois de criar as contas que precisa, você pode desligar o cadastro aberto em **Authentication > Sign In / Providers > Allow new users to sign up**. Aí novas contas só nascem por convite (Authentication > Users > Invite).

## 2. Publicar no Cloudflare Pages (via GitHub)

1. Crie um repositório no GitHub e envie `index.html`, `style.css`, `script.js`, `config.js`, `README.md` (e a pasta `supabase/`).
2. No Cloudflare: **Workers & Pages > Create > Pages > Connect to Git**, escolha o repositório.
3. Configuração de build: *Framework preset* = **None**, *Build command* = (vazio), *Build output directory* = `/` (raiz).
4. Salve e faça o deploy. Cada `git push` publica de novo.

## 3. Importar os CSVs

1. Abra a **planilha-banco** do app antigo (a do Drive). Em cada aba abaixo: *Arquivo > Fazer download > Valores separados por vírgula (.csv)*.
2. Abra cada CSV e **troque a linha 1** (cabeçalho) pelo texto indicado. Não mexa na ordem das colunas nem nas demais linhas:
- Aba **Credores** → tabela `stg_credores` → cabeçalho da linha 1:
  `credor,tipo,valor_inicial,juros_am,vencimento,obs,inicio,meses`
- Aba **Locais** → tabela `stg_locais` → cabeçalho da linha 1:
  `localizacao,municipio,responsavel,previsto,ajuste,obs,origem`
- Aba **Lancamentos** → tabela `stg_lancamentos` → cabeçalho da linha 1:
  `nr,data,natureza,valor,tipo,origem,destino,historico,finalidade,forma,prazo,data_pagto,juros,pago,quando,valor_pago,obs,obs2,credor,anexos`
- Aba **Ensacamento** → tabela `stg_ensacamento` → cabeçalho da linha 1:
  `data,equipe,ensacador,localizacao,municipio,sacos,valor_saco,total,saida,fardos_qtd,fardos_valor,fardos_total,outras,data_pagto,modalidade,obs1,obs2`
- Aba **Entregas** → tabela `stg_entregas` → cabeçalho da linha 1:
  `data,responsavel,localizacao,municipio,saida,peso_carga,peso_saco,destino,obs`
- Aba **Diario** → tabela `stg_diario` → cabeçalho da linha 1:
  `data,quem,com_quem,acao,providenciado,obs`
- Aba **Faturamento** → tabela `stg_faturamento` → cabeçalho da linha 1:
  `sentido,ordem,data,numero,emissao_propria,valor,qtd,qtd_milho,qtd_sorgo,doc,ie,cod_parte,parte,endereco,municipio,cep,lancado,cod_nota,produto,anexos,situacao,data_pagto,data_liberacao,qtd_entregues,valor_entregues,qtd_atestados,valor_atestados,qtd_incremento,valor_incremento`
3. No Supabase: **Table Editor**, abra a tabela `stg_*` correspondente, **Insert > Import data from CSV** e envie o arquivo. (Pelo terminal também serve: `\copy stg_lancamentos from 'Lancamentos.csv' csv header`.)
4. Importe os credores **antes** de conferir os lançamentos: o vínculo do lançamento ao credor é feito pelo nome.
5. No **SQL Editor** rode `select public.importar_dados();`. O retorno mostra quantas linhas entraram em cada tabela e avisa se algum lançamento citar credor inexistente.
6. Rode `select public.reconstruir_listas();` para recriar as opções de origens, destinos, equipes etc. a partir dos dados importados.
7. Confira os totais (compare Controle Financeiro e Credores com o app antigo). Se estiver certo, apague as tabelas de passagem (bloco "Limpeza" no fim do `03_importacao_csv.sql`).

Notas: datas em `dd/mm/aaaa` e números em `1.234,56` são convertidos automaticamente. O `NR` dos lançamentos é preservado e a sequência continua depois do maior número. Notas de faturamento repetidas (mesmo sentido + número + código) são ignoradas. A importação foi escrita sem poder ser executada num Postgres real aqui; rode primeiro num projeto de teste.

## 4. O que mudou em relação ao Apps Script

| Antes (Apps Script) | Agora |
|---|---|
| `google.script.run...chamar(token, fn, args)` | `api(fn, ...args)` chama `supabase-js` (`ROTAS` em `script.js`) |
| Planilha Google (abas) | Tabelas Postgres com PK, FKs e CHECKs |
| Login próprio com hash em Script Properties | Supabase Auth (e-mail e senha), perfis em `profiles` |
| Permissões no código (`SO_ADMIN_`, `ESCRITA_`) | **RLS no banco** (o código do navegador também checa, só para mensagens amigáveis) |
| Anexos no Drive | Supabase Storage, bucket privado `anexos`, link assinado de 5 minutos |
| Aba `Log` | Tabela `log_atividades` preenchida por triggers (só admin lê) |
| `LockService` | Não é necessário: `nr` vem de sequência e há índices únicos |
| `<?!= include() ?>` | `<link>` e `<script src>` |

A coluna `_row` (nº da linha da planilha) virou o `id` da tabela. Credor passou a ser chave estrangeira (`lancamentos.credor_id`): renomear um credor atualiza todos os lançamentos automaticamente e excluir um credor em uso é bloqueado pelo banco.

## 5. O que não pôde ser convertido (e alternativas)

- **Importar direto de link do Drive/.ods** (`importarDados`, `importarFaturamento`, `cadastrarCredores`): dependia de `DriveApp`. Alternativa: CSV (seção 3). Os botões continuam na tela e avisam isso.
- **Backup "copiar a planilha no Drive"**: agora o botão baixa um arquivo `.json` com todas as tabelas. Para backup completo do banco use os backups do Supabase (planos pagos têm backup diário) ou `pg_dump`.
- **Criar usuário com senha pela tela de administração**: exigiria a `service_role`, que não pode ficar no navegador. Cada pessoa cria a própria conta e o admin só define o perfil. Alternativa: convidar em Authentication > Users > Invite.
- **Anexos antigos do Drive**: continuam abrindo pelo link do Drive enquanto os arquivos existirem e estiverem compartilhados. Para trazê-los ao Supabase, baixe a pasta e anexe de novo nas notas desejadas.
- **Leitura automática de PDF/foto**: continua no navegador (como antes), então depende do mesmo código de leitura da tela; XML segue sendo o mais confiável.
- Limite de 1.000 linhas por consulta do Supabase: o código já busca em páginas de 1.000. Para bases muito grandes, o ideal é mover os cálculos (Controle, Estoque, Dashboard) para views ou RPCs SQL.

## 6. Segurança

- `anon` não tem permissão em nenhuma tabela; sem login o site só mostra a tela de entrada.
- Mesmo que alguém altere o JavaScript no navegador, o banco recusa o que o perfil não permite (RLS + `GRANT` por coluna em `app_config` e `profiles`).
- Considere ativar *Leaked password protection* e confirmação de e-mail em Authentication.
