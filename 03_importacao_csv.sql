-- =====================================================================
--  03_importacao_csv.sql  —  Importação dos CSVs das suas planilhas
--  Passo a passo no README. Resumo:
--   1) Rode este arquivo (cria tabelas "stg_*" 100% texto + as funções de conversão).
--   2) Importe cada CSV na tabela stg_* correspondente (Table Editor > Import data from CSV).
--   3) Rode:  select public.importar_dados();   (no SQL Editor)
--   4) Confira os totais e rode a seção "Limpeza" no final.
--  As tabelas stg_* ficam fechadas para o app (RLS ligada, sem política = ninguém acessa).
-- =====================================================================

-- ---------- conversores (formato brasileiro) ----------
create or replace function public.br_num(t text) returns numeric
language plpgsql immutable set search_path = '' as $$
declare s text;
begin
  if t is null or btrim(t) = '' then return null; end if;
  s := regexp_replace(btrim(t), '[^0-9,.\-]', '', 'g');
  if s = '' then return null; end if;
  if position(',' in s) > 0 then s := replace(replace(s, '.', ''), ',', '.');
  elsif s !~ '^-?[0-9]+\.[0-9]{1,3}$' then s := replace(s, '.', '');
  end if;
  return s::numeric;
exception when others then return null;
end $$;

create or replace function public.br_date(t text) returns date
language plpgsql immutable set search_path = '' as $$
declare m text[];
begin
  if t is null or btrim(t) = '' then return null; end if;
  m := regexp_match(btrim(t), '^(\d{4})[-/](\d{2})[-/](\d{2})');
  if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
  m := regexp_match(btrim(t), '^(\d{1,2})/(\d{1,2})/(\d{2,4})');
  if m is not null then
    return make_date(case when m[3]::int < 100 then 2000 + m[3]::int else m[3]::int end, m[2]::int, m[1]::int);
  end if;
  return null;
exception when others then return null;
end $$;

create or replace function public.br_simnao(t text) returns text
language sql immutable set search_path = '' as $$
  select case upper(translate(btrim(coalesce(t,'')), 'ãÃ', 'aA'))
           when 'S' then 'SIM' when 'SIM' then 'SIM'
           when 'N' then 'NÃO' when 'NAO' then 'NÃO' else null end
$$;

create or replace function public.br_txt(t text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(coalesce(t,''), '\s+', ' ', 'g')), '')
$$;

-- ---------- tabelas de passagem (todas as colunas em texto) ----------
-- (este arquivo pode ser rodado de novo sem erro: as tabelas só são criadas se não existirem)
create table if not exists public.stg_listas      (lista text, valor text);
create table if not exists public.stg_credores    (credor text, tipo text, valor_inicial text, juros_am text, vencimento text, obs text, inicio text, meses text);
create table if not exists public.stg_locais      (localizacao text, municipio text, responsavel text, previsto text, ajuste text, obs text, origem text);
create table if not exists public.stg_lancamentos (nr text, data text, natureza text, valor text, tipo text, origem text, destino text, historico text, finalidade text, forma text, prazo text, data_pagto text, juros text, pago text, quando text, valor_pago text, obs text, obs2 text, credor text, anexos text);
create table if not exists public.stg_ensacamento (data text, equipe text, ensacador text, localizacao text, municipio text, sacos text, valor_saco text, total text, saida text, fardos_qtd text, fardos_valor text, fardos_total text, outras text, data_pagto text, modalidade text, obs1 text, obs2 text);
create table if not exists public.stg_entregas    (data text, responsavel text, localizacao text, municipio text, saida text, peso_carga text, peso_saco text, destino text, obs text);
create table if not exists public.stg_diario      (data text, quem text, com_quem text, acao text, providenciado text, obs text);
create table if not exists public.stg_faturamento (sentido text, ordem text, data text, numero text, emissao_propria text, valor text, qtd text, qtd_milho text, qtd_sorgo text, doc text, ie text, cod_parte text, parte text, endereco text, municipio text, cep text, lancado text, cod_nota text, produto text, anexos text, situacao text, data_pagto text, data_liberacao text,
                                    qtd_entregues text, valor_entregues text, qtd_atestados text, valor_atestados text, qtd_incremento text, valor_incremento text);

alter table public.stg_listas      enable row level security;
alter table public.stg_credores    enable row level security;
alter table public.stg_locais      enable row level security;
alter table public.stg_lancamentos enable row level security;
alter table public.stg_ensacamento enable row level security;
alter table public.stg_entregas    enable row level security;
alter table public.stg_diario      enable row level security;
alter table public.stg_faturamento enable row level security;
revoke all on public.stg_listas, public.stg_credores, public.stg_locais, public.stg_lancamentos,
              public.stg_ensacamento, public.stg_entregas, public.stg_diario, public.stg_faturamento from anon, authenticated;

-- ---------- conversão das tabelas stg_* para as tabelas finais ----------
create or replace function public.importar_dados() returns text
language plpgsql security invoker set search_path = public as $$
declare r text := ''; n int; sem_credor int;
begin
  -- listas (acrescenta as opções que ainda não existem)
  insert into listas (lista, valor, ordem)
  select upper(btrim(lista)), btrim(valor), 1000 + row_number() over ()
    from stg_listas where br_txt(lista) is not null and br_txt(valor) is not null
  on conflict (lista, (upper(btrim(valor)))) do nothing;
  get diagnostics n = row_count; r := r || 'listas: ' || n || E'\n';

  -- credores
  insert into credores (credor, tipo, valor_inicial, juros_am, vencimento, obs, inicio, meses)
  select br_txt(credor), coalesce(br_txt(tipo), 'Pessoa'), coalesce(br_num(valor_inicial), 0), br_num(juros_am),
         br_date(vencimento), br_txt(obs), br_date(inicio), br_num(meses)
    from stg_credores where br_txt(credor) is not null
  on conflict ((upper(btrim(credor)))) do nothing;
  get diagnostics n = row_count; r := r || 'credores: ' || n || E'\n';

  -- locais
  insert into locais (localizacao, municipio, responsavel, previsto, ajuste, obs, origem)
  select br_txt(localizacao), br_txt(municipio), br_txt(responsavel), br_num(previsto), br_num(ajuste), br_txt(obs),
         case when upper(coalesce(origem,'')) like '%COMPRA%' then 'Compra' else 'Produção' end
    from stg_locais where br_txt(localizacao) is not null
  on conflict ((upper(btrim(localizacao)))) do nothing;
  get diagnostics n = row_count; r := r || 'locais: ' || n || E'\n';

  -- lançamentos (preserva o NR da planilha; credor é ligado pelo nome)
  insert into lancamentos (nr, data, natureza, valor, tipo, origem, destino, historico, finalidade, forma, prazo, data_pagto,
                           juros, pago, quando, valor_pago, obs, obs2, credor_id, anexos)
  select coalesce(br_num(s.nr)::bigint, nextval('lancamentos_nr_seq')), br_date(s.data), coalesce(br_txt(s.natureza), 'Despesa'), br_num(s.valor),
         br_txt(s.tipo), br_txt(s.origem), br_txt(s.destino), br_txt(s.historico), br_txt(s.finalidade), br_txt(s.forma),
         br_num(s.prazo)::int, br_date(s.data_pagto), br_num(s.juros), br_simnao(s.pago), br_date(s.quando), br_num(s.valor_pago),
         br_txt(s.obs), br_txt(s.obs2), c.id, br_txt(s.anexos)
    from stg_lancamentos s
    left join credores c on upper(btrim(c.credor)) = upper(btrim(s.credor))
   where br_date(s.data) is not null and coalesce(br_num(s.valor), 0) > 0;
  get diagnostics n = row_count; r := r || 'lancamentos: ' || n || E'\n';
  select count(*) into sem_credor from stg_lancamentos s
   where br_txt(s.credor) is not null and not exists (select 1 from credores c where upper(btrim(c.credor)) = upper(btrim(s.credor)));
  if sem_credor > 0 then r := r || 'ATENCAO: ' || sem_credor || ' lancamento(s) citam credor que nao existe em credores (ficaram sem credor).' || E'\n'; end if;
  perform setval('lancamentos_nr_seq', greatest((select coalesce(max(nr), 0) from lancamentos), 1));

  -- ensacamento
  insert into ensacamento (data, equipe, ensacador, localizacao, municipio, sacos, valor_saco, total, saida, fardos_qtd,
                           fardos_valor, fardos_total, outras, data_pagto, modalidade, obs1, obs2)
  select br_date(data), br_txt(equipe), br_txt(ensacador), br_txt(localizacao), br_txt(municipio),
         coalesce(br_num(sacos),0), coalesce(br_num(valor_saco),0),
         coalesce(br_num(total), round(coalesce(br_num(sacos),0) * coalesce(br_num(valor_saco),0), 2)), coalesce(br_num(saida),0),
         coalesce(br_num(fardos_qtd),0), coalesce(br_num(fardos_valor),0),
         coalesce(br_num(fardos_total), round(coalesce(br_num(fardos_qtd),0) * coalesce(br_num(fardos_valor),0), 2)), coalesce(br_num(outras),0),
         br_date(data_pagto), br_txt(modalidade), br_txt(obs1), br_txt(obs2)
    from stg_ensacamento where br_date(data) is not null;
  get diagnostics n = row_count; r := r || 'ensacamento: ' || n || E'\n';

  -- entregas
  insert into entregas (data, responsavel, localizacao, municipio, saida, peso_carga, peso_saco, destino, obs)
  select br_date(data), br_txt(responsavel), br_txt(localizacao), br_txt(municipio), br_num(saida), br_num(peso_carga),
         coalesce(br_num(peso_saco), case when coalesce(br_num(peso_carga),0) > 0 then round(br_num(peso_carga) / br_num(saida), 2) end), br_txt(destino), br_txt(obs)
    from stg_entregas where br_date(data) is not null and coalesce(br_num(saida), 0) > 0;
  get diagnostics n = row_count; r := r || 'entregas: ' || n || E'\n';

  -- diário
  insert into diario (data, quem, com_quem, acao, providenciado, obs)
  select br_date(data), br_txt(quem), br_txt(com_quem), br_txt(acao),
         case when upper(left(btrim(coalesce(providenciado,'')), 1)) = 'S' then 'S' else 'N' end, br_txt(obs)
    from stg_diario where br_date(data) is not null and br_txt(acao) is not null;
  get diagnostics n = row_count; r := r || 'diario: ' || n || E'\n';

  -- faturamento (notas repetidas são ignoradas pelo índice único)
  insert into faturamento (sentido, ordem, data, numero, emissao_propria, valor, qtd, qtd_milho, qtd_sorgo, doc, ie, cod_parte, parte,
                           endereco, municipio, cep, lancado, cod_nota, produto, anexos, situacao, data_pagto, data_liberacao,
                           qtd_entregues, valor_entregues, qtd_atestados, valor_atestados, qtd_incremento, valor_incremento)
  select case when upper(translate(btrim(sentido),'íÍ','iI')) like 'SAIDA%' then 'Saída' else 'Entrada' end,
         br_txt(ordem), br_date(data), br_txt(numero), br_simnao(emissao_propria), coalesce(br_num(valor), 0),
         br_num(qtd), br_num(qtd_milho), br_num(qtd_sorgo), br_txt(doc), br_txt(ie), br_txt(cod_parte), br_txt(parte),
         br_txt(endereco), br_txt(municipio), br_txt(cep), br_simnao(lancado), br_txt(cod_nota), br_txt(produto), br_txt(anexos),
         case when br_date(data_pagto) is not null then 'SIM' else br_simnao(situacao) end,
         br_date(data_pagto), br_date(data_liberacao),
         round(br_num(qtd_entregues)), br_num(valor_entregues), round(br_num(qtd_atestados)), br_num(valor_atestados), round(br_num(qtd_incremento)), br_num(valor_incremento)
    from stg_faturamento where br_date(data) is not null and br_txt(numero) is not null
  on conflict (sentido, (upper(btrim(numero))), (coalesce(upper(btrim(cod_parte)), ''))) do nothing;
  get diagnostics n = row_count; r := r || 'faturamento: ' || n || E'\n';

  return r;
end $$;
revoke all on function public.importar_dados() from public, anon, authenticated;
-- (execute no SQL Editor, que roda como "postgres"; o app não pode chamar esta função)

-- ---------- Opcional: reconstruir as listas a partir dos dados já importados ----------
-- (a aba "Listas" da planilha é larga e não entra no CSV simples; isto recria origens, destinos etc.)
create or replace function public.reconstruir_listas() returns text
language plpgsql set search_path = public as $$
declare n int := 0; c int;
begin
  insert into listas (lista, valor, ordem)
  select l, v, 5000 from (
    select 'ORIGENS' l, upper(btrim(origem)) v from lancamentos
    union select 'DESTINOS', upper(btrim(destino)) from lancamentos
    union select 'HISTÓRICOS', upper(btrim(historico)) from lancamentos
    union select 'FINALIDADES', upper(btrim(finalidade)) from lancamentos
    union select 'FORMAS', upper(btrim(forma)) from lancamentos
    union select 'CATEGORIAS DESPESA', upper(btrim(tipo)) from lancamentos where natureza <> 'Receita'
    union select 'CATEGORIAS RECEITA', upper(btrim(tipo)) from lancamentos where natureza = 'Receita'
    union select 'EQUIPES', upper(btrim(equipe)) from ensacamento
    union select 'ENSACADORES', upper(btrim(ensacador)) from ensacamento
    union select 'MODALIDADES', upper(btrim(modalidade)) from ensacamento
    union select 'MUNICÍPIOS', upper(btrim(municipio)) from ensacamento
    union select 'MUNICÍPIOS', upper(btrim(municipio)) from entregas
    union select 'DESTINOS ENTREGA', upper(btrim(destino)) from entregas
  ) t where v is not null and v <> ''
  on conflict (lista, (upper(btrim(valor)))) do nothing;
  get diagnostics c = row_count;
  return c || ' opção(ões) acrescentada(s).';
end $$;
revoke all on function public.reconstruir_listas() from public, anon, authenticated;

-- ---------- Limpeza (rode só depois de conferir os dados) ----------
-- drop table public.stg_listas, public.stg_credores, public.stg_locais, public.stg_lancamentos,
--            public.stg_ensacamento, public.stg_entregas, public.stg_diario, public.stg_faturamento;
-- drop function public.importar_dados();
