-- =====================================================================
--  02_rls.sql  —  Row Level Security com o menor privilégio possível
--  Perfis: pendente / bloqueado (nada), consulta (só lê), editor (lê e grava),
--          admin (tudo, inclusive configurações, usuários, log e remoção de opções).
--  O papel "anon" (visitante sem login) NÃO tem acesso a nada.
-- =====================================================================

-- 1) Tira tudo de anon e do público; depois concede só o necessário a "authenticated".
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Funções chamadas pelas políticas e pela tela (somente usuários logados)
grant execute on function public.perfil_atual(), public.pode_ler(), public.pode_editar(), public.is_admin() to authenticated;
grant execute on function public.renomear_opcao(text,text,text), public.resetar_listas()                    to authenticated;

-- 2) Ativa RLS em todas as tabelas
alter table public.profiles       enable row level security;
alter table public.app_config     enable row level security;
alter table public.listas_padrao  enable row level security;
alter table public.listas         enable row level security;
alter table public.credores       enable row level security;
alter table public.lancamentos    enable row level security;
alter table public.locais         enable row level security;
alter table public.ensacamento    enable row level security;
alter table public.entregas       enable row level security;
alter table public.diario         enable row level security;
alter table public.faturamento    enable row level security;
alter table public.anexos         enable row level security;
alter table public.log_atividades enable row level security;

-- 3) Tabelas de dados: leitura = consulta/editor/admin; escrita = editor/admin
grant select, insert, update, delete on public.credores, public.lancamentos, public.locais,
      public.ensacamento, public.entregas, public.diario, public.faturamento to authenticated;
grant usage, select on all sequences in schema public to authenticated;

do $$
declare t text;
begin
  foreach t in array array['credores','lancamentos','locais','ensacamento','entregas','diario','faturamento'] loop
    execute format('create policy %I on public.%I for select to authenticated using (public.pode_ler())',   t||'_sel', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.pode_editar())', t||'_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.pode_editar()) with check (public.pode_editar())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.pode_editar())', t||'_del', t);
  end loop;
end $$;

-- 4) Listas: editor acrescenta opções; só admin renomeia/remove
grant select, insert, update, delete on public.listas to authenticated;
create policy listas_sel on public.listas for select to authenticated using (public.pode_ler());
create policy listas_ins on public.listas for insert to authenticated with check (public.pode_editar());
create policy listas_upd on public.listas for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy listas_del on public.listas for delete to authenticated using (public.is_admin());

grant select on public.listas_padrao to authenticated;
create policy listas_padrao_sel on public.listas_padrao for select to authenticated using (public.pode_ler());

-- 5) Configurações: todos leem, só admin altera (a linha única não pode ser criada nem apagada pelo app)
grant select, update (nome, subtitulo, tema, prefixo_repasse, prefixo_silo, dias_alerta, tipos) on public.app_config to authenticated;
create policy app_config_sel on public.app_config for select to authenticated using (public.pode_ler());
create policy app_config_upd on public.app_config for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- 6) Perfis: cada um vê o próprio; admin vê todos e muda só o campo "perfil"
grant select on public.profiles to authenticated;
grant update (perfil) on public.profiles to authenticated;
create policy profiles_sel_self  on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_sel_admin on public.profiles for select to authenticated using (public.is_admin());
create policy profiles_upd_admin on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- 7) Anexos (metadados): leem todos com acesso; editor cria; admin apaga
grant select, insert, delete on public.anexos to authenticated;
create policy anexos_sel on public.anexos for select to authenticated using (public.pode_ler());
create policy anexos_ins on public.anexos for insert to authenticated with check (public.pode_editar() and criado_por = auth.uid());
create policy anexos_del on public.anexos for delete to authenticated using (public.is_admin());

-- 8) Log: só admin lê; ninguém grava pelo app (apenas os triggers)
grant select on public.log_atividades to authenticated;
create policy log_sel on public.log_atividades for select to authenticated using (public.is_admin());
