-- =====================================================================
--  06_controle_faturamento.sql  —  aba "Controle de Faturamento"
--  Notas (NR NF, cliente, emissão, valor), colunas de datas de liberação
--  (inclusive "A LIBERAR", sem data) e os valores liberados em cada data.
--  Rode uma vez no SQL Editor (depois dos arquivos 01 e 02).
-- =====================================================================
create table if not exists public.cf_notas (
  id        bigint generated always as identity primary key,
  nr_nf     text not null check (char_length(btrim(nr_nf)) > 0),
  cliente   text,
  emissao   date,
  valor     numeric(14,2) not null default 0 check (valor >= 0),
  obs       text,
  destaque  boolean not null default false,       -- linha destacada em azul
  criado_em timestamptz not null default now()
);
create unique index if not exists cf_notas_nf_uk
  on public.cf_notas (upper(btrim(nr_nf)), upper(btrim(coalesce(cliente, ''))));

create table if not exists public.cf_datas (
  id     bigint generated always as identity primary key,
  data   date,                                    -- vazio = coluna "A LIBERAR"
  titulo text not null default 'A LIBERAR',
  ordem  int  not null default 0
);
create unique index if not exists cf_datas_data_uk on public.cf_datas (data) where data is not null;

create table if not exists public.cf_liberacoes (
  nota_id bigint not null references public.cf_notas(id) on delete cascade,
  data_id bigint not null references public.cf_datas(id) on delete cascade,
  valor   numeric(14,2) not null check (valor > 0),
  primary key (nota_id, data_id)
);
create index if not exists cf_liberacoes_data_idx on public.cf_liberacoes (data_id);

-- permissões mínimas (mesmas regras das outras tabelas: lê quem tem acesso; grava editor/admin)
revoke all on public.cf_notas, public.cf_datas, public.cf_liberacoes from anon, authenticated;
grant select, insert, update, delete on public.cf_notas, public.cf_datas, public.cf_liberacoes to authenticated;
alter table public.cf_notas      enable row level security;
alter table public.cf_datas      enable row level security;
alter table public.cf_liberacoes enable row level security;

do $$
declare t text;
begin
  foreach t in array array['cf_notas','cf_datas','cf_liberacoes'] loop
    execute format('drop policy if exists %I on public.%I', t||'_sel', t);
    execute format('drop policy if exists %I on public.%I', t||'_ins', t);
    execute format('drop policy if exists %I on public.%I', t||'_upd', t);
    execute format('drop policy if exists %I on public.%I', t||'_del', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.pode_ler())', t||'_sel', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.pode_editar())', t||'_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.pode_editar()) with check (public.pode_editar())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.pode_editar())', t||'_del', t);
    execute format('drop trigger if exists %I on public.%I', 'log_'||t, t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_auditoria()', 'log_'||t, t);
  end loop;
end $$;
