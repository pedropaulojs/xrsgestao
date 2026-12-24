-- =====================================================================
--  04_storage.sql  —  Bucket privado para anexos (PDF, XML, fotos) com menor privilégio
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anexos', 'anexos', false, 8388608,
        array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif','text/xml','application/xml'])
on conflict (id) do update
  set public = false, file_size_limit = 8388608,
      allowed_mime_types = excluded.allowed_mime_types;

-- Leitura (via link assinado temporário): consulta, editor e admin
create policy anexos_storage_select on storage.objects for select to authenticated
  using (bucket_id = 'anexos' and public.pode_ler());

-- Envio: editor/admin, somente dentro da pasta com o próprio id de usuário
create policy anexos_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'anexos' and public.pode_editar()
              and (storage.foldername(name))[1] = auth.uid()::text);

-- Remoção: somente admin (não existe update: arquivos são imutáveis)
create policy anexos_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'anexos' and public.is_admin());
