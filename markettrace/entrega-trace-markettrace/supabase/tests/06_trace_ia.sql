-- Trace (0009): isolamento por empresa e permissões. Roda numa transação e termina com ROLLBACK.
begin;
create temp table ctx (k text primary key, v uuid);
grant all on ctx to anon, authenticated;

insert into public.platform_admins (email) values ('super@teste.com') on conflict do nothing;
-- dona (conta A), super admin da plataforma, outra conta X
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'dona@teste.com', '{"conta_nome":"Agência A"}'),
  ('00000000-0000-0000-0000-00000000000f', 'super@teste.com', '{"conta_nome":"Admin"}'),
  ('00000000-0000-0000-0000-000000000099', 'x@teste.com', '{"conta_nome":"Agência X"}');

do $$ declare acc uuid; c1 uuid; c2 uuid; begin
  select id into acc from public.accounts where owner_id = '00000000-0000-0000-0000-00000000000a';
  insert into public.companies (account_id, nome) values (acc, 'Empresa 1') returning id into c1;
  insert into public.companies (account_id, nome) values (acc, 'Empresa 2') returning id into c2;
  insert into ctx values ('acc', acc), ('c1', c1), ('c2', c2);
  -- convites: editor só da Empresa 1, leitor de todas
  insert into public.invitations (account_id, email, papel, empresas) values
    (acc, 'editor@teste.com', 'editor', array[c1]),
    (acc, 'leitor@teste.com', 'leitor', null);
end $$;
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000e', 'editor@teste.com', '{}'),
  ('00000000-0000-0000-0000-00000000000c', 'leitor@teste.com', '{}');

do $$ begin
  assert (select count(*) from public.account_members m join ctx on ctx.k = 'acc' and m.account_id = ctx.v) = 3, 'dona + editor + leitor';
end $$;

set local role authenticated;

-- 1) memória: dona aprova; editor só propõe (pendente) e só na empresa a que tem acesso
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
do $$ declare c1 uuid := (select v from ctx where k = 'c1'); begin
  insert into public.ai_memory (company_id, title, content, status, created_by)
  values (c1, 'Tom de voz', 'Direto e técnico', 'approved', '00000000-0000-0000-0000-00000000000a');
  assert (select approved_by from public.ai_memory) = '00000000-0000-0000-0000-00000000000a', 'aprovação registrada';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', true);
do $$ declare c1 uuid := (select v from ctx where k = 'c1'); c2 uuid := (select v from ctx where k = 'c2'); id1 uuid; n int; begin
  insert into public.ai_memory (company_id, title, content, created_by)
  values (c1, 'Ideia', 'Sugestão do editor', '00000000-0000-0000-0000-00000000000e') returning id into id1;
  begin insert into public.ai_memory (company_id, title, content, status, created_by)
    values (c1, 'Furo', 'x', 'approved', '00000000-0000-0000-0000-00000000000e');
    assert false, 'editor não cria já aprovado';
  exception when insufficient_privilege then null; end;
  begin insert into public.ai_memory (company_id, title, content, created_by)
    values (c2, 'Furo', 'x', '00000000-0000-0000-0000-00000000000e');
    assert false, 'editor não escreve em empresa sem acesso';
  exception when insufficient_privilege then null; end;
  begin update public.ai_memory set status = 'approved' where id = id1;
    get diagnostics n = row_count; assert n = 0, 'editor não aprova a própria memória';
  exception when insufficient_privilege then null; end;
  assert (select count(*) from public.ai_memory) = 2, 'editor vê as 2 da Empresa 1';
end $$;

-- 2) leitor lê, não escreve; outra conta não vê nada
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
do $$ declare c1 uuid := (select v from ctx where k = 'c1'); begin
  assert (select count(*) from public.ai_memory) = 2, 'leitor vê a memória';
  begin insert into public.ai_memory (company_id, title, content, created_by)
    values (c1, 'Furo', 'x', '00000000-0000-0000-0000-00000000000c'); assert false, 'leitor não escreve';
  exception when insufficient_privilege then null; end;
  begin insert into public.ai_sources (company_id, title, url, created_by)
    values (c1, 'Fonte', 'https://a.com', '00000000-0000-0000-0000-00000000000c'); assert false, 'leitor não cria fonte';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000099', true);
do $$ begin
  assert (select count(*) from public.ai_memory) = 0, 'outra conta não vê a memória';
  assert (select count(*) from public.ai_sources) = 0 and (select count(*) from public.ai_briefs) = 0, 'nem fontes nem análises';
end $$;

-- 3) fontes e documentos: editor cria; colunas da função (análise/extração) e análises são intocáveis
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', true);
do $$ declare c1 uuid := (select v from ctx where k = 'c1'); sid uuid; begin
  insert into public.ai_sources (company_id, title, url, created_by)
  values (c1, 'Concorrente', 'https://a.com', '00000000-0000-0000-0000-00000000000e') returning id into sid;
  begin update public.ai_sources set analysis_status = 'done', analysis_markdown = 'forjado' where id = sid;
    assert false, 'cliente não escreve a análise';
  exception when insufficient_privilege then null; end;
  begin insert into public.ai_briefs (company_id, created_by, question)
    values (c1, '00000000-0000-0000-0000-00000000000e', 'pergunta forjada'); assert false, 'cliente não escreve briefs';
  exception when insufficient_privilege then null; end;
  insert into public.ai_documents (company_id, kind, name, mime_type, size_bytes, storage_path, created_by)
  values (c1, 'reference', 'plano.pdf', 'application/pdf', 100, c1 || '/a.pdf', '00000000-0000-0000-0000-00000000000e');
  begin insert into public.ai_documents (company_id, kind, name, mime_type, size_bytes, storage_path, created_by)
    values (c1, 'brand_manual', 'manual.pdf', 'application/pdf', 100, c1 || '/b.pdf', '00000000-0000-0000-0000-00000000000e');
    assert false, 'manual da marca só a dona';
  exception when insufficient_privilege then null; end;
  begin update public.ai_documents set extracted_text = 'forjado', extraction_status = 'done';
    assert false, 'cliente não escreve o texto extraído';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
do $$ declare c1 uuid := (select v from ctx where k = 'c1'); begin
  insert into public.ai_documents (company_id, kind, name, mime_type, size_bytes, storage_path, created_by)
  values (c1, 'brand_manual', 'manual.pdf', 'application/pdf', 100, c1 || '/m.pdf', '00000000-0000-0000-0000-00000000000a');
  assert (select count(*) from public.ai_documents) = 2, 'dona vê os 2 documentos';
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000099', true);
do $$ begin
  assert (select count(*) from public.ai_sources) = 0 and (select count(*) from public.ai_documents) = 0
    and (select count(*) from public.ai_memory_versions) = 0, 'outra conta não vê fontes, documentos nem versões';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
do $$ begin
  assert (select count(*) from public.ai_sources) = 1 and (select count(*) from public.ai_documents) = 2, 'leitor lê fontes e documentos';
end $$;
reset role; set local role authenticated;

-- 4) a função (service role) escreve análise e extração; cota soma conversa + análises + fontes
reset role;
do $$ declare c1 uuid := (select v from ctx where k = 'c1'); acc uuid := (select v from ctx where k = 'acc'); begin
  insert into public.ai_briefs (company_id, created_by, question, status)
  values (c1, '00000000-0000-0000-0000-00000000000e', 'Pergunta real da equipe', 'done');
  update public.ai_sources set analysis_status = 'done', analysis_markdown = 'ok', analyzed_at = now();
  insert into public.ai_messages (account_id, company_id, user_id, pergunta, resposta)
  values (acc, c1, '00000000-0000-0000-0000-00000000000e', 'oi', 'olá');
  assert (select count(*) from public.ai_briefs) = 1;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
do $$ declare acc uuid := (select v from ctx where k = 'acc'); q record; begin
  select * into q from public.ai_quota(acc);
  assert q.usadas = 3, 'cota = 1 conversa + 1 análise + 1 fonte analisada, veio ' || q.usadas;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000099', true);
do $$ declare acc uuid := (select v from ctx where k = 'acc'); n int; begin
  select count(*) into n from public.ai_quota(acc);
  assert n = 0, 'outra conta não consulta a cota alheia';
end $$;

-- 5) backoffice: só super admin configura; provedor compatível exige https
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
do $$ begin
  begin perform public.admin_ai_save('compativel', 'm', 'k', false, true, 20); assert false, 'dona não configura a IA';
  exception when others then if sqlerrm not like 'Acesso restrito%' then raise; end if; end;
  begin perform public.admin_ai_status(); assert false;
  exception when others then if sqlerrm not like 'Acesso restrito%' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000f', true);
do $$ declare s record; begin
  begin perform public.admin_ai_save('compativel', 'openai/gpt-oss-120b', 'gsk_abc1234', false, true, 20, false, 'http://inseguro.com', 'x');
    assert false, 'http não é aceito';
  exception when others then if sqlerrm not like 'Informe o endereço%' then raise; end if; end;
  perform public.admin_ai_save('compativel', 'openai/gpt-oss-120b', 'gsk_abc1234', false, true, 20, false,
    'https://api.groq.com/openai/v1/', 'Seja direta e prática.', 16000, 2000, 'llama-3.3-70b');
  select * into s from public.admin_ai_status();
  assert s.provedor = 'compativel' and s.base_url = 'https://api.groq.com/openai/v1' and s.chave_final = '1234'
    and s.comando_geral = 'Seja direta e prática.' and s.ativo and s.max_input_chars = 16000 and s.max_output_tokens = 2000
    and s.modelo_reserva = 'llama-3.3-70b', 'configuração salva';
  assert s.mensagens_mes = 3, 'uso do mês no backoffice, veio ' || s.mensagens_mes;
end $$;
-- a chave nunca é legível pelo cliente
do $$ begin
  begin perform chave from public.ai_settings; assert false, 'chave não pode ser lida';
  exception when insufficient_privilege then null; end;
end $$;

rollback;
select 'trace-ia OK' as resultado;
