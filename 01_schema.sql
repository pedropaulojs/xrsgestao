-- =====================================================================
--  01_schema.sql  —  Controle Financeiro XRS  (Supabase / Postgres)
--  Rode no SQL Editor do Supabase, na ordem: 01, 02, 03, 04.
-- =====================================================================
create extension if not exists pgcrypto;

-- ---------- Perfis de usuário (ligados ao Supabase Auth) ----------
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  nome       text,
  perfil     text not null default 'pendente'
             check (perfil in ('pendente','consulta','editor','admin','bloqueado')),
  criado_em  timestamptz not null default now()
);
create unique index profiles_email_uk on public.profiles (lower(email));

-- ---------- Configurações (linha única) ----------
create table public.app_config (
  id              boolean primary key default true check (id),
  nome            text not null default 'XRS',
  subtitulo       text not null default 'Controle Financeiro',
  tema            text not null default 'claro' check (tema in ('claro','escuro')),
  prefixo_repasse text not null default 'XRS' check (char_length(prefixo_repasse) between 2 and 20),
  prefixo_silo    text not null default 'SILO' check (char_length(prefixo_silo) between 2 and 20),
  dias_alerta     int  not null default 7 check (dias_alerta between 0 and 90),
  tipos           jsonb not null default '[{"nome":"Despesa","efeito":"debito","base":true},{"nome":"Receita","efeito":"credito","base":true}]'::jsonb
);
insert into public.app_config (id) values (true);

-- ---------- Listas de opções (categorias, origens, equipes...) ----------
create table public.listas_padrao (
  lista text not null,
  valor text not null,
  ordem int  not null,
  primary key (lista, valor)
);
create table public.listas (
  id    bigint generated always as identity primary key,
  lista text not null,
  valor text not null check (char_length(btrim(valor)) > 0),
  ordem int  not null default 0
);
create unique index listas_lista_valor_uk on public.listas (lista, upper(btrim(valor)));

-- ---------- Credores (quem eu devo) ----------
create table public.credores (
  id            bigint generated always as identity primary key,
  credor        text not null check (char_length(btrim(credor)) >= 2),
  tipo          text not null default 'Pessoa',
  valor_inicial numeric(14,2) not null default 0 check (valor_inicial >= 0),
  juros_am      numeric(7,3) check (juros_am is null or juros_am between 0 and 100),
  vencimento    date,
  obs           text,
  inicio        date,
  meses         numeric(7,2) check (meses is null or meses between 0 and 600)
);
create unique index credores_nome_uk on public.credores (upper(btrim(credor)));

-- ---------- Lançamentos financeiros ----------
create sequence public.lancamentos_nr_seq;
create table public.lancamentos (
  id          bigint generated always as identity primary key,
  nr          bigint not null unique default nextval('public.lancamentos_nr_seq'),
  data        date not null,
  natureza    text not null default 'Despesa',
  valor       numeric(14,2) not null check (valor > 0),
  tipo        text,
  origem      text,
  destino     text,
  historico   text,
  finalidade  text,
  forma       text,
  prazo       int,
  data_pagto  date,
  juros       numeric(7,3),
  pago        text check (pago in ('SIM','NÃO')),
  quando      date,
  valor_pago  numeric(14,2),
  obs         text,
  obs2        text,
  credor_id   bigint references public.credores(id) on update cascade on delete restrict,
  anexos      text,          -- "idAnexo~nome|idAnexo~nome" (compatível com a tela atual)
  criado_por  uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em   timestamptz not null default now()
);
alter sequence public.lancamentos_nr_seq owned by public.lancamentos.nr;
create index lancamentos_data_idx    on public.lancamentos (data);
create index lancamentos_credor_idx  on public.lancamentos (credor_id);
create index lancamentos_pago_idx    on public.lancamentos (pago) where pago = 'NÃO';

-- ---------- Locais de estoque ----------
create table public.locais (
  id          bigint generated always as identity primary key,
  localizacao text not null check (char_length(btrim(localizacao)) > 0),
  municipio   text,
  responsavel text,
  previsto    numeric(14,2),
  ajuste      numeric(14,2),
  obs         text,
  origem      text not null default 'Produção' check (origem in ('Produção','Compra'))
);
create unique index locais_nome_uk on public.locais (upper(btrim(localizacao)));

-- ---------- Ensacamento ----------
create table public.ensacamento (
  id           bigint generated always as identity primary key,
  data         date not null,
  equipe       text,
  ensacador    text,
  localizacao  text,
  municipio    text,
  sacos        numeric(14,2) not null default 0,
  valor_saco   numeric(14,4) not null default 0,
  total        numeric(14,2) not null default 0,
  saida        numeric(14,2) not null default 0,
  fardos_qtd   numeric(14,2) not null default 0,
  fardos_valor numeric(14,4) not null default 0,
  fardos_total numeric(14,2) not null default 0,
  outras       numeric(14,2) not null default 0,
  data_pagto   date,
  modalidade   text,
  obs1         text,
  obs2         text
);
create index ensacamento_data_idx on public.ensacamento (data);

-- ---------- Entregas (carregos) ----------
create table public.entregas (
  id          bigint generated always as identity primary key,
  data        date not null,
  responsavel text,
  localizacao text,
  municipio   text,
  saida       numeric(14,2) not null check (saida > 0),
  peso_carga  numeric(14,2),
  peso_saco   numeric(14,2),
  destino     text,
  obs         text
);
create index entregas_data_idx on public.entregas (data);

-- ---------- Diário ----------
create table public.diario (
  id            bigint generated always as identity primary key,
  data          date not null,
  quem          text,
  com_quem      text,
  acao          text not null check (char_length(btrim(acao)) > 0),
  providenciado text not null default 'N' check (providenciado in ('S','N')),
  obs           text
);

-- ---------- Faturamento (notas de entrada e saída) ----------
create table public.faturamento (
  id              bigint generated always as identity primary key,
  sentido         text not null check (sentido in ('Entrada','Saída')),
  ordem           text,
  data            date not null,
  numero          text not null check (char_length(btrim(numero)) > 0),
  emissao_propria text check (emissao_propria in ('SIM','NÃO')),
  valor           numeric(14,2) not null default 0 check (valor >= 0),
  qtd             numeric(14,3) check (qtd is null or qtd >= 0),
  qtd_milho       numeric(14,3),
  qtd_sorgo       numeric(14,3),
  doc             text,
  ie              text,
  cod_parte       text,
  parte           text,
  endereco        text,
  municipio       text,
  cep             text,
  lancado         text check (lancado in ('SIM','NÃO')),
  cod_nota        text,
  produto         text,
  anexos          text,
  situacao        text check (situacao in ('SIM','NÃO')),
  data_pagto      date,
  data_liberacao  date,
  -- notas de saída: sacos entregues / atestados / com incremento de 20% e seus valores
  qtd_entregues   numeric(14,0) check (qtd_entregues  is null or qtd_entregues  >= 0),
  valor_entregues numeric(14,2) check (valor_entregues is null or valor_entregues >= 0),
  qtd_atestados   numeric(14,0) check (qtd_atestados  is null or qtd_atestados  >= 0),
  valor_atestados numeric(14,2) check (valor_atestados is null or valor_atestados >= 0),
  qtd_incremento  numeric(14,0) check (qtd_incremento is null or qtd_incremento >= 0),
  valor_incremento numeric(14,2) check (valor_incremento is null or valor_incremento >= 0),
  check (data_pagto is null or situacao = 'SIM')
);
create unique index faturamento_nota_uk
  on public.faturamento (sentido, upper(btrim(numero)), coalesce(upper(btrim(cod_parte)), ''));
create index faturamento_data_idx on public.faturamento (data);

-- ---------- Anexos (metadados; o arquivo fica no Supabase Storage) ----------
create table public.anexos (
  id          uuid primary key default gen_random_uuid(),
  caminho     text not null unique,         -- caminho no bucket "anexos"
  nome        text not null,
  mime        text not null,
  tamanho     bigint not null check (tamanho > 0 and tamanho <= 8388608),
  criado_por  uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em   timestamptz not null default now()
);

-- ---------- Log de atividades (preenchido só por trigger) ----------
create table public.log_atividades (
  id       bigint generated always as identity primary key,
  quando   timestamptz not null default now(),
  usuario  text,
  acao     text not null,
  detalhe  text
);
create index log_atividades_quando_idx on public.log_atividades (quando desc);

-- ---------- Funções auxiliares de permissão ----------
create or replace function public.perfil_atual() returns text
language sql stable security definer set search_path = '' as $$
  select perfil from public.profiles where id = auth.uid()
$$;
create or replace function public.pode_ler() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.perfil_atual() in ('consulta','editor','admin'), false)
$$;
create or replace function public.pode_editar() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.perfil_atual() in ('editor','admin'), false)
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.perfil_atual() = 'admin', false)
$$;

-- ---------- Novo usuário: cria o perfil (o 1º vira admin; os demais ficam pendentes) ----------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, nome, perfil)
  values (new.id, lower(new.email), split_part(new.email, '@', 1),
          case when exists (select 1 from public.profiles) then 'pendente' else 'admin' end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Impede que um perfil seja alterado além do campo "perfil" e protege o último admin ----------
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.id := old.id; new.email := old.email; new.criado_em := old.criado_em;
  if old.perfil = 'admin' and new.perfil <> 'admin'
     and not exists (select 1 from public.profiles where perfil = 'admin' and id <> old.id) then
    raise exception 'Não é possível rebaixar o último administrador.';
  end if;
  return new;
end $$;
create trigger profiles_guard_trg before update on public.profiles
  for each row execute function public.profiles_guard();

-- ---------- Auditoria (quem fez o quê) ----------
create or replace function public.log_auditoria() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_user text; v_id text; v_det text;
begin
  select email into v_user from public.profiles where id = auth.uid();
  v_id := coalesce((to_jsonb(coalesce(new, old))->>'id'), '');
  v_det := left(tg_table_name || ' #' || v_id, 200);
  insert into public.log_atividades (usuario, acao, detalhe)
  values (coalesce(v_user, '(sistema)'), lower(tg_op), v_det);
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['lancamentos','ensacamento','entregas','locais','diario','credores','faturamento','listas','app_config','profiles'] loop
    execute format('create trigger log_%1$s after insert or update or delete on public.%1$s for each row execute function public.log_auditoria()', t);
  end loop;
end $$;

-- ---------- Listas padrão (valores originais da planilha) ----------
insert into public.listas_padrao (lista, valor, ordem) values
  ('CATEGORIAS DESPESA','ADIANTAMENTO',1),
  ('CATEGORIAS DESPESA','ADMINISTRATIVA',2),
  ('CATEGORIAS DESPESA','ADMINISTRATIVO – ADV.',3),
  ('CATEGORIAS DESPESA','COMBUSTÍVEL',4),
  ('CATEGORIAS DESPESA','CONTRIBUIÇÃO XRS',5),
  ('CATEGORIAS DESPESA','DIÁRIAS ADM',6),
  ('CATEGORIAS DESPESA','EMDAGRO – LICITAÇÃO',7),
  ('CATEGORIAS DESPESA','FINANCEIRA – CAPITAL',8),
  ('CATEGORIAS DESPESA','FINANCEIRA – JUROS',9),
  ('CATEGORIAS DESPESA','IMPOSTO ESTADUAL',10),
  ('CATEGORIAS DESPESA','IMPOSTO FEDERAL',11),
  ('CATEGORIAS DESPESA','IMPOSTO MUNICIPAL',12),
  ('CATEGORIAS DESPESA','LOGÍSTICA',13),
  ('CATEGORIAS DESPESA','MATERIAL DIVERSOS',14),
  ('CATEGORIAS DESPESA','OPERACIONAL',15),
  ('CATEGORIAS DESPESA','OUTRAS',16),
  ('CATEGORIAS DESPESA','SILO – ALIMENTAÇÃO',17),
  ('CATEGORIAS DESPESA','SILO – AQUISIÇÃO',18),
  ('CATEGORIAS DESPESA','SILO – BARBANTES',19),
  ('CATEGORIAS DESPESA','SILO – CARREGO/DESCARREGO',20),
  ('CATEGORIAS DESPESA','SILO – COMBUSTÍVEL',21),
  ('CATEGORIAS DESPESA','SILO – EQUIPAMENTOS',22),
  ('CATEGORIAS DESPESA','SILO – FARDOS SACOS',23),
  ('CATEGORIAS DESPESA','SILO – MÃO DE OBRA',24),
  ('CATEGORIAS DESPESA','SILO – OUTRAS DESP.',25),
  ('CATEGORIAS DESPESA','SILO – PESAGEM',26),
  ('CATEGORIAS DESPESA','SILO – TRANSPORTE',27),
  ('CATEGORIAS DESPESA','VIAGEM A SERVIÇOS',28),
  ('CATEGORIAS RECEITA','LICITAÇÃO',1),
  ('CATEGORIAS RECEITA','PREST. CONTAS',2),
  ('CATEGORIAS RECEITA','EMPRÉSTIMO BANC.',3),
  ('CATEGORIAS RECEITA','EMPRÉSTIMO – CAP',4),
  ('CATEGORIAS RECEITA','EMPRÉSTIMO – JUROS',5),
  ('ORIGENS','LOJA',1),
  ('ORIGENS','LOJA X BB',2),
  ('ORIGENS','LOJA X BOIS',3),
  ('ORIGENS','LOJA 218',4),
  ('ORIGENS','MAGUINHO',5),
  ('ORIGENS','NININHO',6),
  ('ORIGENS','BB',7),
  ('ORIGENS','TIO JR',8),
  ('ORIGENS','BIRA',9),
  ('ORIGENS','LUCY POSTO',10),
  ('ORIGENS','LUCY POSTO – FILHA',11),
  ('ORIGENS','ROGÉRIO MOURA',12),
  ('ORIGENS','REINALDO AGRO XINGO',13),
  ('ORIGENS','ERINALDO BERTOLINO',14),
  ('ORIGENS','LENINHA',15),
  ('DESTINOS','XRSZA',1),
  ('DESTINOS','XRSWE',2),
  ('DESTINOS','XRSME',3),
  ('DESTINOS','XRSTC',4),
  ('DESTINOS','LOJA',5),
  ('DESTINOS','NININHO',6),
  ('DESTINOS','MAGUINHO',7),
  ('DESTINOS','TIO JR',8),
  ('DESTINOS','LUCY',9),
  ('DESTINOS','EDIGAL',10),
  ('DESTINOS','PIMPINHO',11),
  ('DESTINOS','FERNANDO PALESTINA',12),
  ('DESTINOS','JAIME LAGOA PORCO',13),
  ('DESTINOS','FABIANO FEITOSA',14),
  ('DESTINOS','IVAN SILAGEM',15),
  ('HISTÓRICOS','OUTROS',1),
  ('HISTÓRICOS','EMPRÉSTIMO',2),
  ('HISTÓRICOS','ENSACAMENTO',3),
  ('HISTÓRICOS','JUROS',4),
  ('HISTÓRICOS','BANCOS',5),
  ('HISTÓRICOS','LOGISTICA',6),
  ('HISTÓRICOS','COMPRA',7),
  ('HISTÓRICOS','SERVIÇOS',8),
  ('HISTÓRICOS','EQUIPAMENTOS',9),
  ('HISTÓRICOS','COMBUSTÍVEL',10),
  ('HISTÓRICOS','COLHEITA SILO',11),
  ('HISTÓRICOS','CARREGO/DESCARREGO',12),
  ('HISTÓRICOS','FINANCIAMENTO CRESOL',13),
  ('HISTÓRICOS','ADIANTAMENTO APOIO',14),
  ('FINALIDADES','FRETE',1),
  ('FINALIDADES','PAGAMENTO CHAPAS',2),
  ('FINALIDADES','PESAGEM CARGA',3),
  ('FINALIDADES','ALUGUEL DE BARRACAS',4),
  ('FINALIDADES','PAGTO CUSTEIOS',5),
  ('FINALIDADES','AJUDA DE CUSTO',6),
  ('TIPOS DE CREDOR','Pessoa',1),
  ('TIPOS DE CREDOR','Banco',2),
  ('TIPOS DE CREDOR','Fornecedor',3),
  ('TIPOS DE CREDOR','Loja / empresa',4),
  ('TIPOS DE CREDOR','Outro',5),
  ('FORMAS','PIX',1),
  ('FORMAS','EM MÃOS',2),
  ('FORMAS','TRANSF. BB',3),
  ('FORMAS','DEP. EM CC',4),
  ('FORMAS','LEVANTAMENTO EM ESPÉCIE',5),
  ('EQUIPES','EDIGAL',1),
  ('EQUIPES','FERNANDO',2),
  ('EQUIPES','OLIVIA',3),
  ('EQUIPES','PIMPINHO',4),
  ('EQUIPES','JOYCE',5),
  ('EQUIPES','DOUGLAS',6),
  ('EQUIPES','JUAZEIRO BA',7),
  ('EQUIPES','NANDO – SORGO',8),
  ('EQUIPES','MARCOSSUEL',9),
  ('EQUIPES','WENDOLY',10),
  ('EQUIPES','SUPORTE',11),
  ('EQUIPES','CARREGO – FERNANDO',12),
  ('ENSACADORES','APOIO – EDIGAL',1),
  ('ENSACADORES','APOIO – FERNANDO',2),
  ('ENSACADORES','APOIO – JOYCE',3),
  ('ENSACADORES','APOIO – MAGUINHO – SUPERVISÃO',4),
  ('ENSACADORES','APOIO – OLIVIA',5),
  ('ENSACADORES','APOIO – PIMPINHO',6),
  ('ENSACADORES','APOIO – PIPI',7),
  ('ENSACADORES','MO - DEYVISSON',8),
  ('ENSACADORES','MO – DIVACI – EQUIPE',9),
  ('ENSACADORES','MO – FRANCIELA(TETINHA)',10),
  ('ENSACADORES','MO – GERALDO / JÚNIOR',11),
  ('ENSACADORES','MO – GORDO DE ZENAIDE',12),
  ('ENSACADORES','MO – JAIME',13),
  ('ENSACADORES','MO – TITA',14),
  ('ENSACADORES','MO – VITOR GABRIEL',15),
  ('ENSACADORES','MO – ZE DE TATU',16),
  ('ENSACADORES','OUTRAS DIÁRIAS',17),
  ('ENSACADORES','SILO – BARBANTES',18),
  ('ENSACADORES','SILO – BARBANTES - PEDIK',19),
  ('ENSACADORES','SILO – BARBANTES – EDIGAL',20),
  ('ENSACADORES','SILO – BARBANTES – XINGO',21),
  ('ENSACADORES','SILO – CARREGO E DESCARREGO',22),
  ('ENSACADORES','SILO – COMBUSTÍVEL',23),
  ('ENSACADORES','SILO – EQUIPAMENTOS',24),
  ('ENSACADORES','SILO – FARDOS – EDIGAL',25),
  ('ENSACADORES','SILO – FARDOS – OUTRAS LOJAS',26),
  ('ENSACADORES','SILO – FARDOS – XINGO',27),
  ('ENSACADORES','SILO – FRETE',28),
  ('ENSACADORES','SILO – JOYCE',29),
  ('ENSACADORES','SILO – MÃO DE OBRA',30),
  ('ENSACADORES','SILO – RETIRADA',31),
  ('ENSACADORES','SILO – TRANSPORTE EQUIPE',32),
  ('ENSACADORES','SILO – DESPESAS DIVERSAS',33),
  ('MUNICÍPIOS','AL – BATALHA',1),
  ('MUNICÍPIOS','AL – CACIMBINHAS',2),
  ('MUNICÍPIOS','AL – IGREJA NOVA',3),
  ('MUNICÍPIOS','AL – MAJOR ISIDORO',4),
  ('MUNICÍPIOS','AL – MINADOR NEGRÃO',5),
  ('MUNICÍPIOS','AL – OLIVENÇA',6),
  ('MUNICÍPIOS','AL – PENEDO',7),
  ('MUNICÍPIOS','AL – POV. SÃO MARCOS',8),
  ('MUNICÍPIOS','AL – SÃO SEBASTIÃO',9),
  ('MUNICÍPIOS','AL – TEOTÔNIO VILELA',10),
  ('MUNICÍPIOS','BA - JEREMOABO',11),
  ('MUNICÍPIOS','BA – JUAZEIRO',12),
  ('MUNICÍPIOS','BA – PEDRO ALEXANDRE',13),
  ('MUNICÍPIOS','SE – CANINDÉ',14),
  ('MUNICÍPIOS','SE – GARARU',15),
  ('MUNICÍPIOS','SE – GLORIA',16),
  ('MUNICÍPIOS','SE – POÇO REDONDO',17),
  ('MUNICÍPIOS','SE – PORTO DA FOLHA',18),
  ('DESTINOS ENTREGA','POÇO REDONDO – GALPÃO PREFEITURA',1),
  ('DESTINOS ENTREGA','PORTO DA FOLHA – GINÁSIO ESPORTE',2),
  ('DESTINOS ENTREGA','CANINDÉ – NININHO',3),
  ('DESTINOS ENTREGA','GARARU – GALPÃO PREFEITURA',4),
  ('DESTINOS ENTREGA','GARARU – FAZENDA NETO',5),
  ('DESTINOS ENTREGA','GLORIA – LOCAL WENDOLY',6),
  ('MODALIDADES','PIX',1),
  ('MODALIDADES','EM MÃOS',2),
  ('MODALIDADES','TRANSF. BB',3),
  ('MODALIDADES','DEP. EM CC',4);
insert into public.listas (lista, valor, ordem)
select lista, valor, ordem from public.listas_padrao;

-- ---------- RPCs administrativas ----------
-- Renomeia uma opção e propaga para os registros já gravados. Retorna quantos registros mudaram.
create or replace function public.renomear_opcao(p_lista text, p_antigo text, p_novo text) returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0; c int; novo text := btrim(p_novo);
begin
  if not public.is_admin() then raise exception 'Esta função é só para administradores.'; end if;
  if novo = '' then raise exception 'Digite o novo texto.'; end if;
  update public.listas set valor = novo where lista = p_lista and upper(btrim(valor)) = upper(btrim(p_antigo));

  if p_lista = 'CATEGORIAS DESPESA' then
    update public.lancamentos set tipo = novo where upper(btrim(tipo)) = upper(btrim(p_antigo)) and natureza <> 'Receita'; get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'CATEGORIAS RECEITA' then
    update public.lancamentos set tipo = novo where upper(btrim(tipo)) = upper(btrim(p_antigo)) and natureza = 'Receita'; get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'ORIGENS' then
    update public.lancamentos set origem = novo where upper(btrim(origem)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'DESTINOS' then
    update public.lancamentos set destino = novo where upper(btrim(destino)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'HISTÓRICOS' then
    update public.lancamentos set historico = novo where upper(btrim(historico)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'FINALIDADES' then
    update public.lancamentos set finalidade = novo where upper(btrim(finalidade)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'FORMAS' then
    update public.lancamentos set forma = novo where upper(btrim(forma)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'EQUIPES' then
    update public.ensacamento set equipe = novo where upper(btrim(equipe)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
    update public.entregas set responsavel = novo where upper(btrim(responsavel)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
    update public.locais set responsavel = novo where upper(btrim(responsavel)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'ENSACADORES' then
    update public.ensacamento set ensacador = novo where upper(btrim(ensacador)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'MUNICÍPIOS' then
    update public.ensacamento set municipio = novo where upper(btrim(municipio)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
    update public.entregas set municipio = novo where upper(btrim(municipio)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
    update public.locais set municipio = novo where upper(btrim(municipio)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'DESTINOS ENTREGA' then
    update public.entregas set destino = novo where upper(btrim(destino)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  elsif p_lista = 'MODALIDADES' then
    update public.ensacamento set modalidade = novo where upper(btrim(modalidade)) = upper(btrim(p_antigo)); get diagnostics c = row_count; n := n + c;
  end if;
  return n;
end $$;

-- Restaura as listas padrão (listas livres mantêm o que você acrescentou).
create or replace function public.resetar_listas() returns text
language plpgsql security definer set search_path = '' as $$
declare livres text[] := array['ORIGENS','DESTINOS','FINALIDADES','HISTÓRICOS','ENSACADORES','EQUIPES','MUNICÍPIOS','DESTINOS ENTREGA'];
begin
  if not public.is_admin() then raise exception 'Esta função é só para administradores.'; end if;
  delete from public.listas where not (lista = any (livres));
  insert into public.listas (lista, valor, ordem)
    select p.lista, p.valor, p.ordem from public.listas_padrao p
    on conflict (lista, (upper(btrim(valor)))) do nothing;
  return 'Listas restauradas.';
end $$;
