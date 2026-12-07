-- ============================================================================
-- HOME CENTER — Banco de dados no Supabase
-- ----------------------------------------------------------------------------
-- Como usar: Supabase → SQL Editor → New query → cole este arquivo → Run.
-- Pode rodar de novo sem problema (o script é idempotente).
--
-- Modelo: uma FAMÍLIA com até dois MEMBROS (cada um com o próprio login).
--   • Cada membro ocupa um "slot": perfil1 (titular) ou perfil2 (convidado).
--   • Todo registro tem escopo: 'casal' (os dois veem) ou o slot do dono
--     (só o dono vê — nem o titular enxerga o pessoal do outro).
--   • As regras abaixo (RLS) valem no próprio banco: não dá para burlar pela
--     tela nem pelo código do site.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Família, membros e convites
-- ---------------------------------------------------------------------------
create table if not exists public.familias (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null default 'Nossa família',
  config      jsonb not null default '{}'::jsonb,   -- metas mensais etc.
  regras      jsonb not null default '{}'::jsonb,   -- categorias aprendidas
  criado_por  uuid not null references auth.users(id) on delete restrict,
  criado_em   timestamptz not null default now()
);

create table if not exists public.membros (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  familia_id  uuid not null references public.familias(id) on delete cascade,
  slot        text not null check (slot in ('perfil1', 'perfil2')),
  papel       text not null default 'membro' check (papel in ('titular', 'membro')),
  nome        text not null,
  email       text not null,
  criado_em   timestamptz not null default now(),
  unique (familia_id, slot)
);

create table if not exists public.convites (
  email       text primary key,                     -- sempre em minúsculas
  familia_id  uuid not null references public.familias(id) on delete cascade,
  slot        text not null check (slot in ('perfil1', 'perfil2')),
  nome        text not null,
  criado_por  uuid not null references auth.users(id) on delete cascade,
  criado_em   timestamptz not null default now(),
  unique (familia_id, slot)
);

-- ---------------------------------------------------------------------------
-- 2. Dados do app (o conteúdo de cada registro fica em "dados", como no app)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['contas', 'entidades', 'transacoes', 'documentos', 'lista', 'notas'] loop
    execute format($f$
      create table if not exists public.%I (
        id             text primary key,
        familia_id     uuid not null references public.familias(id) on delete cascade,
        escopo         text not null check (escopo in ('casal', 'perfil1', 'perfil2')),
        dados          jsonb not null,
        atualizado_em  timestamptz not null default now(),
        atualizado_por uuid default auth.uid()
      )$f$, t);
    execute format('create index if not exists %I on public.%I (familia_id)', t || '_familia_idx', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Funções auxiliares das regras (rodam com privilégio, sem expor dados)
-- ---------------------------------------------------------------------------
create or replace function public.minha_familia() returns uuid
language sql stable security definer set search_path = public as $$
  select familia_id from public.membros where user_id = auth.uid()
$$;

create or replace function public.meu_slot() returns text
language sql stable security definer set search_path = public as $$
  select slot from public.membros where user_id = auth.uid()
$$;

create or replace function public.sou_titular() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select papel = 'titular' from public.membros where user_id = auth.uid()), false)
$$;

-- Regra central: é da minha família E (é do casal OU é o meu escopo pessoal)
create or replace function public.pode_ver(p_escopo text, p_familia uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_familia = public.minha_familia()
     and (p_escopo = 'casal' or p_escopo = public.meu_slot())
$$;

-- ---------------------------------------------------------------------------
-- 4. Regras de acesso (Row Level Security)
-- ---------------------------------------------------------------------------
alter table public.familias enable row level security;
alter table public.membros  enable row level security;
alter table public.convites enable row level security;

drop policy if exists familia_ver on public.familias;
create policy familia_ver on public.familias for select to authenticated
  using (id = public.minha_familia());
drop policy if exists familia_alterar on public.familias;
create policy familia_alterar on public.familias for update to authenticated
  using (id = public.minha_familia()) with check (id = public.minha_familia());

drop policy if exists membros_ver on public.membros;
create policy membros_ver on public.membros for select to authenticated
  using (familia_id = public.minha_familia());

drop policy if exists convites_ver on public.convites;
create policy convites_ver on public.convites for select to authenticated
  using (familia_id = public.minha_familia());

do $$
declare t text;
begin
  foreach t in array array['contas', 'entidades', 'transacoes', 'documentos', 'lista', 'notas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_ver', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.pode_ver(escopo, familia_id))', t || '_ver', t);
    execute format('drop policy if exists %I on public.%I', t || '_inserir', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.pode_ver(escopo, familia_id))', t || '_inserir', t);
    execute format('drop policy if exists %I on public.%I', t || '_alterar', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.pode_ver(escopo, familia_id)) with check (public.pode_ver(escopo, familia_id))', t || '_alterar', t);
    execute format('drop policy if exists %I on public.%I', t || '_apagar', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.pode_ver(escopo, familia_id))', t || '_apagar', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Ações (criar família, convidar, aceitar convite, mudar o próprio nome)
-- ---------------------------------------------------------------------------
create or replace function public.criar_familia(p_nome_familia text, p_meu_nome text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_familia uuid;
  v_email   text;
begin
  if auth.uid() is null then raise exception 'Faça login primeiro.'; end if;
  if exists (select 1 from public.membros where user_id = auth.uid()) then
    raise exception 'Você já faz parte de uma família.';
  end if;
  select lower(email) into v_email from auth.users where id = auth.uid();
  insert into public.familias (nome, criado_por)
    values (coalesce(nullif(trim(p_nome_familia), ''), 'Nossa família'), auth.uid())
    returning id into v_familia;
  insert into public.membros (user_id, familia_id, slot, papel, nome, email)
    values (auth.uid(), v_familia, 'perfil1', 'titular',
            coalesce(nullif(trim(p_meu_nome), ''), split_part(v_email, '@', 1)), v_email);
  return v_familia;
end $$;

create or replace function public.convidar_membro(p_email text, p_nome text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_email   text := lower(trim(p_email));
  v_familia uuid := public.minha_familia();
begin
  if not public.sou_titular() then raise exception 'Só o titular pode convidar.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido.'; end if;
  if exists (select 1 from public.membros where familia_id = v_familia and slot = 'perfil2') then
    raise exception 'A família já tem os dois membros.';
  end if;
  if exists (select 1 from public.membros where email = v_email) then
    raise exception 'Esse e-mail já participa de uma família.';
  end if;
  if exists (select 1 from public.convites where email = v_email and familia_id <> v_familia) then
    raise exception 'Esse e-mail já tem um convite pendente de outra família.';
  end if;
  delete from public.convites where familia_id = v_familia;
  insert into public.convites (email, familia_id, slot, nome, criado_por)
    values (v_email, v_familia, 'perfil2',
            coalesce(nullif(trim(p_nome), ''), split_part(v_email, '@', 1)), auth.uid());
end $$;

create or replace function public.cancelar_convite() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.sou_titular() then raise exception 'Só o titular pode cancelar convites.'; end if;
  delete from public.convites where familia_id = public.minha_familia();
end $$;

-- Chamada automaticamente no login: se existe convite para o meu e-mail
-- (já confirmado), entro na família. Devolve a família ou null.
create or replace function public.aceitar_convite() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_email      text;
  v_confirmado timestamptz;
  c            public.convites%rowtype;
begin
  if auth.uid() is null then return null; end if;
  if exists (select 1 from public.membros where user_id = auth.uid()) then
    return public.minha_familia();
  end if;
  select lower(email), email_confirmed_at into v_email, v_confirmado from auth.users where id = auth.uid();
  if v_confirmado is null then return null; end if;   -- só e-mail confirmado aceita convite
  select * into c from public.convites where email = v_email;
  if not found then return null; end if;
  insert into public.membros (user_id, familia_id, slot, papel, nome, email)
    values (auth.uid(), c.familia_id, c.slot, 'membro', c.nome, v_email);
  delete from public.convites where email = v_email;
  return c.familia_id;
end $$;

create or replace function public.atualizar_meu_nome(p_nome text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.membros set nome = coalesce(nullif(trim(p_nome), ''), nome) where user_id = auth.uid();
end $$;

revoke execute on function public.criar_familia(text, text), public.convidar_membro(text, text),
  public.cancelar_convite(), public.aceitar_convite(), public.atualizar_meu_nome(text) from anon;

-- Acesso da API só para quem está logado (as regras RLS acima decidem o que cada um vê).
-- Explícito para funcionar mesmo com "conceder acesso a novas tabelas" desligado.
grant usage on schema public to authenticated;
grant select, update on public.familias to authenticated;
grant select on public.membros, public.convites to authenticated;
grant select, insert, update, delete on public.contas, public.entidades, public.transacoes, public.documentos,
  public.lista, public.notas to authenticated;
grant execute on function public.minha_familia(), public.meu_slot(), public.sou_titular(), public.pode_ver(text, uuid),
  public.criar_familia(text, text), public.convidar_membro(text, text), public.cancelar_convite(),
  public.aceitar_convite(), public.atualizar_meu_nome(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Arquivos do Cofre (Storage privado)
--    Caminho: <familia>/<escopo>/<arquivo>  → a mesma regra do casal/pessoal
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
  values ('cofre', 'cofre', false, 26214400)  -- 25 MB por arquivo
  on conflict (id) do nothing;

drop policy if exists cofre_ver on storage.objects;
create policy cofre_ver on storage.objects for select to authenticated
  using (bucket_id = 'cofre'
         and (storage.foldername(name))[1] = public.minha_familia()::text
         and (storage.foldername(name))[2] in ('casal', public.meu_slot()));
drop policy if exists cofre_inserir on storage.objects;
create policy cofre_inserir on storage.objects for insert to authenticated
  with check (bucket_id = 'cofre'
         and (storage.foldername(name))[1] = public.minha_familia()::text
         and (storage.foldername(name))[2] in ('casal', public.meu_slot()));
drop policy if exists cofre_alterar on storage.objects;
create policy cofre_alterar on storage.objects for update to authenticated
  using (bucket_id = 'cofre'
         and (storage.foldername(name))[1] = public.minha_familia()::text
         and (storage.foldername(name))[2] in ('casal', public.meu_slot()))
  with check (bucket_id = 'cofre'
         and (storage.foldername(name))[1] = public.minha_familia()::text
         and (storage.foldername(name))[2] in ('casal', public.meu_slot()));
drop policy if exists cofre_apagar on storage.objects;
create policy cofre_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'cofre'
         and (storage.foldername(name))[1] = public.minha_familia()::text
         and (storage.foldername(name))[2] in ('casal', public.meu_slot()));

-- ---------------------------------------------------------------------------
-- 7. Tempo real (o que um lança aparece na hora para o outro)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['contas', 'entidades', 'transacoes', 'documentos', 'lista', 'notas', 'familias', 'membros'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
