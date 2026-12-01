-- =====================================================================
-- MarketTrace · 0009 · Trace (IA completa por empresa)
-- Memória aprovada, documentos, pesquisa de fontes, análises (briefs) e relatórios,
-- tudo POR EMPRESA e com as mesmas regras de equipe do app (can_see_company / can_edit_company).
-- Também amplia a configuração da IA no backoffice (provedor compatível, comando geral, limites).
-- Rode no SQL Editor DEPOIS do 0008. Pode rodar mais de uma vez.
-- =====================================================================

-- ---------------------------------------------------------------- ajudante de permissão
-- Dono(a) da conta a que a empresa pertence (aprova memória, gerencia documentos da marca).
create or replace function public.is_company_owner(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.companies c
    join public.account_members m on m.account_id = c.account_id
    where c.id = cid and m.user_id = auth.uid() and m.papel = 'owner');
$$;
grant execute on function public.is_company_owner(uuid) to authenticated;

-- ---------------------------------------------------------------- tipos
do $$ begin
  create type public.ai_memory_status as enum ('pending', 'approved', 'archived');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.ai_brief_status as enum ('running', 'done', 'error');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.ai_analysis_status as enum ('none', 'running', 'done', 'error');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.ai_document_kind as enum ('brand_manual', 'reference', 'report_source');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.ai_extraction_status as enum ('pending', 'done', 'error', 'unsupported');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- memória da empresa (governada)
create table if not exists public.ai_memory (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 200),
  content text not null check (char_length(btrim(content)) >= 1),
  category text check (category is null or char_length(category) <= 60),
  status public.ai_memory_status not null default 'pending',
  version integer not null default 1,
  created_by uuid not null references public.profiles (id),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_memory_company_idx on public.ai_memory (company_id, status);

create table if not exists public.ai_memory_versions (
  id bigint generated always as identity primary key,
  memory_id uuid not null references public.ai_memory (id) on delete cascade,
  version integer not null,
  title text not null,
  content text not null,
  changed_by uuid,
  created_at timestamptz not null default now()
);

create or replace function public.ai_memory_before_write()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  if tg_op = 'UPDATE' then
    if new.title is distinct from old.title or new.content is distinct from old.content then
      new.version = old.version + 1;
    end if;
    if new.status = 'approved' and old.status is distinct from 'approved' then
      new.approved_by = auth.uid();
      new.approved_at = now();
    end if;
  elsif tg_op = 'INSERT' and new.status = 'approved' then
    new.approved_by = auth.uid();
    new.approved_at = now();
  end if;
  return new;
end $$;

create or replace function public.ai_memory_after_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.version is distinct from old.version then
    insert into public.ai_memory_versions (memory_id, version, title, content, changed_by)
    values (new.id, new.version, new.title, new.content, auth.uid());
  end if;
  return new;
end $$;

drop trigger if exists ai_memory_before on public.ai_memory;
create trigger ai_memory_before before insert or update on public.ai_memory
  for each row execute function public.ai_memory_before_write();
drop trigger if exists ai_memory_after on public.ai_memory;
create trigger ai_memory_after after insert or update on public.ai_memory
  for each row execute function public.ai_memory_after_write();

-- ---------------------------------------------------------------- análises (escritas só pela função)
create table if not exists public.ai_briefs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  created_by uuid not null references public.profiles (id),
  question text not null check (char_length(btrim(question)) >= 5),
  context text,
  status public.ai_brief_status not null default 'running',
  result_markdown text,
  model text,
  error_message text,
  usage jsonb,
  memory_item_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists ai_briefs_company_idx on public.ai_briefs (company_id, created_at desc);

-- ---------------------------------------------------------------- relatórios salvos
create table if not exists public.ai_reports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  brief_id uuid references public.ai_briefs (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 2 and 200),
  content_markdown text not null check (char_length(btrim(content_markdown)) >= 1),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_reports_company_idx on public.ai_reports (company_id, created_at desc);

create or replace function public.ai_reports_before_update()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists ai_reports_updated on public.ai_reports;
create trigger ai_reports_updated before update on public.ai_reports
  for each row execute function public.ai_reports_before_update();

-- ---------------------------------------------------------------- fontes de pesquisa (analisadas pela IA)
create table if not exists public.ai_sources (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 200),
  url text check (url is null or (char_length(url) <= 2000 and url ~* '^https?://')),
  finding text check (finding is null or char_length(btrim(finding)) >= 1),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  analysis_status public.ai_analysis_status not null default 'none',
  analysis_markdown text,
  analysis_error text,
  analysis_model text,
  analyzed_at timestamptz,
  constraint ai_sources_has_content check (url is not null or finding is not null)
);
create index if not exists ai_sources_company_idx on public.ai_sources (company_id, created_at desc);

-- ---------------------------------------------------------------- documentos
create table if not exists public.ai_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  kind public.ai_document_kind not null default 'reference',
  name text not null check (char_length(btrim(name)) between 1 and 200),
  mime_type text not null check (char_length(mime_type) <= 100),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  storage_path text not null unique check (char_length(storage_path) <= 400),
  extraction_status public.ai_extraction_status not null default 'pending',
  extracted_text text,
  extraction_error text,
  use_in_ai boolean not null default true,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  constraint ai_documents_path_in_company check (storage_path like company_id::text || '/%')
);
create index if not exists ai_documents_company_idx on public.ai_documents (company_id, created_at desc);

-- ---------------------------------------------------------------- RLS
alter table public.ai_memory enable row level security;
alter table public.ai_memory_versions enable row level security;
alter table public.ai_briefs enable row level security;
alter table public.ai_reports enable row level security;
alter table public.ai_sources enable row level security;
alter table public.ai_documents enable row level security;

-- leitura: quem enxerga a empresa
drop policy if exists ai_memory_select on public.ai_memory;
create policy ai_memory_select on public.ai_memory for select to authenticated using (public.can_see_company(company_id));
drop policy if exists ai_memory_versions_select on public.ai_memory_versions;
create policy ai_memory_versions_select on public.ai_memory_versions for select to authenticated
  using (exists (select 1 from public.ai_memory m where m.id = memory_id and public.can_see_company(m.company_id)));
drop policy if exists ai_briefs_select on public.ai_briefs;
create policy ai_briefs_select on public.ai_briefs for select to authenticated using (public.can_see_company(company_id));
drop policy if exists ai_reports_select on public.ai_reports;
create policy ai_reports_select on public.ai_reports for select to authenticated using (public.can_see_company(company_id));
drop policy if exists ai_sources_select on public.ai_sources;
create policy ai_sources_select on public.ai_sources for select to authenticated using (public.can_see_company(company_id));
drop policy if exists ai_documents_select on public.ai_documents;
create policy ai_documents_select on public.ai_documents for select to authenticated using (public.can_see_company(company_id));

-- memória: editor propõe (pendente); dono(a) da conta aprova, edita e arquiva
drop policy if exists ai_memory_insert on public.ai_memory;
create policy ai_memory_insert on public.ai_memory for insert to authenticated
  with check (created_by = auth.uid() and (
    public.is_company_owner(company_id) or (public.can_edit_company(company_id) and status = 'pending')));
drop policy if exists ai_memory_update on public.ai_memory;
create policy ai_memory_update on public.ai_memory for update to authenticated
  using (public.is_company_owner(company_id)
         or (created_by = auth.uid() and public.can_edit_company(company_id) and status = 'pending'))
  with check (public.is_company_owner(company_id)
         or (created_by = auth.uid() and public.can_edit_company(company_id) and status = 'pending'));
drop policy if exists ai_memory_delete on public.ai_memory;
create policy ai_memory_delete on public.ai_memory for delete to authenticated using (public.is_company_owner(company_id));

-- relatórios: editor cria; autor ou dono(a) edita e apaga
drop policy if exists ai_reports_insert on public.ai_reports;
create policy ai_reports_insert on public.ai_reports for insert to authenticated
  with check (created_by = auth.uid() and public.can_edit_company(company_id)
    and (brief_id is null or exists (select 1 from public.ai_briefs b where b.id = brief_id and b.company_id = ai_reports.company_id)));
drop policy if exists ai_reports_update on public.ai_reports;
create policy ai_reports_update on public.ai_reports for update to authenticated
  using (public.is_company_owner(company_id) or (created_by = auth.uid() and public.can_edit_company(company_id)))
  with check (public.is_company_owner(company_id) or (created_by = auth.uid() and public.can_edit_company(company_id)));
drop policy if exists ai_reports_delete on public.ai_reports;
create policy ai_reports_delete on public.ai_reports for delete to authenticated
  using (public.is_company_owner(company_id) or (created_by = auth.uid() and public.can_edit_company(company_id)));

-- fontes: editor cria; autor ou dono(a) edita e apaga
drop policy if exists ai_sources_insert on public.ai_sources;
create policy ai_sources_insert on public.ai_sources for insert to authenticated
  with check (created_by = auth.uid() and public.can_edit_company(company_id));
drop policy if exists ai_sources_update on public.ai_sources;
create policy ai_sources_update on public.ai_sources for update to authenticated
  using (public.is_company_owner(company_id) or (created_by = auth.uid() and public.can_edit_company(company_id)))
  with check (public.is_company_owner(company_id) or (created_by = auth.uid() and public.can_edit_company(company_id)));
drop policy if exists ai_sources_delete on public.ai_sources;
create policy ai_sources_delete on public.ai_sources for delete to authenticated
  using (public.is_company_owner(company_id) or (created_by = auth.uid() and public.can_edit_company(company_id)));

-- documentos: editor anexa (manual da marca só o(a) dono(a)); autor ou dono(a) altera e apaga
drop policy if exists ai_documents_insert on public.ai_documents;
create policy ai_documents_insert on public.ai_documents for insert to authenticated
  with check (created_by = auth.uid() and public.can_edit_company(company_id)
    and (kind <> 'brand_manual' or public.is_company_owner(company_id)));
drop policy if exists ai_documents_update on public.ai_documents;
create policy ai_documents_update on public.ai_documents for update to authenticated
  using (public.is_company_owner(company_id) or (created_by = auth.uid() and kind <> 'brand_manual' and public.can_edit_company(company_id)))
  with check (public.is_company_owner(company_id) or (created_by = auth.uid() and kind <> 'brand_manual' and public.can_edit_company(company_id)));
drop policy if exists ai_documents_delete on public.ai_documents;
create policy ai_documents_delete on public.ai_documents for delete to authenticated
  using (public.is_company_owner(company_id) or (created_by = auth.uid() and kind <> 'brand_manual' and public.can_edit_company(company_id)));

-- ---------------------------------------------------------------- permissões de API (o mínimo)
revoke all on public.ai_memory, public.ai_memory_versions, public.ai_briefs, public.ai_reports,
  public.ai_sources, public.ai_documents from anon, authenticated;
revoke all on function public.ai_memory_before_write(), public.ai_memory_after_write(),
  public.ai_reports_before_update() from public, anon, authenticated;

grant select on public.ai_memory, public.ai_memory_versions, public.ai_briefs, public.ai_reports,
  public.ai_sources, public.ai_documents to authenticated;
grant insert (company_id, title, content, category, status, created_by) on public.ai_memory to authenticated;
grant update (title, content, category, status) on public.ai_memory to authenticated;
grant delete on public.ai_memory to authenticated;
grant insert (company_id, brief_id, title, content_markdown, created_by) on public.ai_reports to authenticated;
grant update (title, content_markdown) on public.ai_reports to authenticated;
grant delete on public.ai_reports to authenticated;
grant insert (company_id, title, url, finding, created_by) on public.ai_sources to authenticated;
grant update (title, url, finding) on public.ai_sources to authenticated;
grant delete on public.ai_sources to authenticated;
-- extração e análise: só a função (service role) escreve
grant insert (company_id, kind, name, mime_type, size_bytes, storage_path, use_in_ai, created_by)
  on public.ai_documents to authenticated;
grant update (kind, name, use_in_ai) on public.ai_documents to authenticated;
grant delete on public.ai_documents to authenticated;

grant select, insert, update, delete on public.ai_memory, public.ai_memory_versions, public.ai_briefs,
  public.ai_reports, public.ai_sources, public.ai_documents to service_role;

-- ---------------------------------------------------------------- Storage (arquivos da IA, privado)
-- O primeiro nível do caminho é sempre o id da empresa: <empresa>/<arquivo>.
create or replace function public.company_from_path(p_name text)
returns uuid language sql immutable set search_path = public as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then split_part(p_name, '/', 1)::uuid
    else null end
$$;
grant execute on function public.company_from_path(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('ai-documents', 'ai-documents', false, 10485760,
   array['application/pdf', 'text/plain', 'text/markdown', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists ai_documents_obj_select on storage.objects;
create policy ai_documents_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'ai-documents' and public.can_see_company(public.company_from_path(name)));
drop policy if exists ai_documents_obj_insert on storage.objects;
create policy ai_documents_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ai-documents' and public.can_edit_company(public.company_from_path(name)));
drop policy if exists ai_documents_obj_delete on storage.objects;
create policy ai_documents_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'ai-documents' and public.can_edit_company(public.company_from_path(name))
    and not exists (select 1 from public.ai_documents d where d.storage_path = storage.objects.name));

-- ---------------------------------------------------------------- configuração da IA (backoffice)
alter table public.ai_settings add column if not exists base_url text;
alter table public.ai_settings add column if not exists comando_geral text not null default '';
alter table public.ai_settings add column if not exists max_input_chars int not null default 20000;
alter table public.ai_settings add column if not exists max_output_tokens int not null default 2500;
alter table public.ai_settings add column if not exists modelo_reserva text;
alter table public.ai_settings drop constraint if exists ai_settings_provedor_check;
alter table public.ai_settings add constraint ai_settings_provedor_check
  check (provedor in ('anthropic', 'openai', 'gemini', 'compativel'));

drop function if exists public.admin_ai_status();
create or replace function public.admin_ai_status()
returns table (provedor text, modelo text, configurada boolean, chave_final text, pesquisa_web boolean, ativo boolean,
  limite_sem_plano int, mensagens_mes bigint, updated_at timestamptz,
  base_url text, comando_geral text, max_input_chars int, max_output_tokens int, modelo_reserva text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Acesso restrito à administração do MarketTrace.'; end if;
  return query select s.provedor, s.modelo, s.chave is not null, s.chave_final, s.pesquisa_web, s.ativo, s.limite_sem_plano,
    ((select count(*) from public.ai_messages m where m.created_at >= date_trunc('month', now()))
      + (select count(*) from public.ai_briefs b where b.created_at >= date_trunc('month', now()))
      + (select count(*) from public.ai_sources a where a.analyzed_at >= date_trunc('month', now()))),
    s.updated_at, s.base_url, s.comando_geral, s.max_input_chars, s.max_output_tokens, s.modelo_reserva
  from public.ai_settings s where s.id = 1;
end $$;

drop function if exists public.admin_ai_save(text, text, text, boolean, boolean, int, boolean);
create or replace function public.admin_ai_save(
  p_provedor text, p_modelo text, p_chave text, p_pesquisa_web boolean, p_ativo boolean, p_limite_sem_plano int,
  p_remover_chave boolean default false, p_base_url text default null, p_comando_geral text default '',
  p_max_input_chars int default 20000, p_max_output_tokens int default 2500, p_modelo_reserva text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_chave text := nullif(trim(coalesce(p_chave, '')), '');
        v_url text := nullif(trim(coalesce(p_base_url, '')), '');
begin
  if not public.is_super_admin() then raise exception 'Acesso restrito à administração do MarketTrace.'; end if;
  if p_provedor not in ('anthropic', 'openai', 'gemini', 'compativel') then raise exception 'Provedor inválido.'; end if;
  if coalesce(trim(p_modelo), '') = '' then raise exception 'Informe o modelo.'; end if;
  if p_provedor = 'compativel' and (v_url is null or v_url !~* '^https://') then
    raise exception 'Informe o endereço (https://…) do provedor compatível.'; end if;
  if length(coalesce(p_comando_geral, '')) > 12000 then raise exception 'O comando geral passou de 12.000 caracteres.'; end if;
  update public.ai_settings set
    provedor = p_provedor,
    modelo = trim(p_modelo),
    chave = case when p_remover_chave then null when v_chave is not null then v_chave else chave end,
    chave_final = case when p_remover_chave then null when v_chave is not null then right(v_chave, 4) else chave_final end,
    pesquisa_web = p_pesquisa_web,
    ativo = p_ativo and (case when p_remover_chave then false else (v_chave is not null or chave is not null) end),
    limite_sem_plano = greatest(0, coalesce(p_limite_sem_plano, 0)),
    base_url = case when p_provedor = 'compativel' then regexp_replace(v_url, '/+$', '') else null end,
    comando_geral = coalesce(p_comando_geral, ''),
    max_input_chars = least(400000, greatest(4000, coalesce(p_max_input_chars, 20000))),
    max_output_tokens = least(16000, greatest(200, coalesce(p_max_output_tokens, 2500))),
    modelo_reserva = nullif(trim(coalesce(p_modelo_reserva, '')), ''),
    updated_at = now()
  where id = 1;
  insert into public.audit_log (actor_id, acao, tabela, registro_id, detalhes)
  values (auth.uid(), 'update', 'ai_settings', '1', jsonb_build_object('provedor', p_provedor, 'modelo', p_modelo,
    'chave_trocada', v_chave is not null, 'chave_removida', p_remover_chave, 'ativo', p_ativo, 'comando_geral_alterado', true));
end $$;

revoke execute on function public.admin_ai_status() from anon;
revoke execute on function public.admin_ai_save(text, text, text, boolean, boolean, int, boolean, text, text, int, int, text) from anon;
grant execute on function public.admin_ai_status() to authenticated;
grant execute on function public.admin_ai_save(text, text, text, boolean, boolean, int, boolean, text, text, int, int, text) to authenticated;

-- ---------------------------------------------------------------- cota mensal: conversa + análises + fontes
create or replace function public.ai_quota(p_account uuid)
returns table (disponivel boolean, usadas bigint, limite int)
language plpgsql stable security definer set search_path = public as $$
declare v_lim int; v_ok boolean;
begin
  if not (public.is_member(p_account) or public.is_super_admin()) then return; end if;
  select s.ativo and s.chave is not null into v_ok from public.ai_settings s where s.id = 1;
  if public.account_unlimited(p_account) then
    v_lim := null;
  else
    select case when a.plan_id is null then (select limite_sem_plano from public.ai_settings where id = 1) else p.ia_mensagens_mes end
      into v_lim from public.accounts a left join public.plans p on p.id = a.plan_id where a.id = p_account;
  end if;
  return query select coalesce(v_ok, false),
    ((select count(*) from public.ai_messages m where m.account_id = p_account and m.created_at >= date_trunc('month', now()))
     + (select count(*) from public.ai_briefs b join public.companies c on c.id = b.company_id
          where c.account_id = p_account and b.created_at >= date_trunc('month', now()))
     + (select count(*) from public.ai_sources s join public.companies c on c.id = s.company_id
          where c.account_id = p_account and s.analyzed_at >= date_trunc('month', now()))),
    v_lim;
end $$;
