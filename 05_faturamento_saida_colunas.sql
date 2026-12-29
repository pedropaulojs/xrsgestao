-- =====================================================================
--  05_faturamento_saida_colunas.sql
--  Só precisa rodar se você JÁ executou o 01_schema.sql antigo.
--  (Quem criar o banco agora com o 01 e o 03 atualizados não precisa deste arquivo.)
--  Acrescenta nas notas de SAÍDA: sacos entregues, atestados e com +20%, cada um com seu valor.
-- =====================================================================
alter table public.faturamento
  add column if not exists qtd_entregues    numeric(14,0) check (qtd_entregues  is null or qtd_entregues  >= 0),
  add column if not exists valor_entregues  numeric(14,2) check (valor_entregues is null or valor_entregues >= 0),
  add column if not exists qtd_atestados    numeric(14,0) check (qtd_atestados  is null or qtd_atestados  >= 0),
  add column if not exists valor_atestados  numeric(14,2) check (valor_atestados is null or valor_atestados >= 0),
  add column if not exists qtd_incremento   numeric(14,0) check (qtd_incremento is null or qtd_incremento >= 0),
  add column if not exists valor_incremento numeric(14,2) check (valor_incremento is null or valor_incremento >= 0);

-- tabela de passagem do CSV (se já existir)
do $$
begin
  if to_regclass('public.stg_faturamento') is not null then
    alter table public.stg_faturamento
      add column if not exists qtd_entregues text, add column if not exists valor_entregues text,
      add column if not exists qtd_atestados text, add column if not exists valor_atestados text,
      add column if not exists qtd_incremento text, add column if not exists valor_incremento text;
  end if;
end $$;
-- Depois rode de novo o 03_importacao_csv.sql (ele é reexecutável) para atualizar a função importar_dados().
