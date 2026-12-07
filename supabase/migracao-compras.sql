-- ===========================================================================
-- Home Center — Compras (lista de compras + notas fiscais NFC-e)
-- Rode UMA vez no Supabase: SQL Editor → New query → colar → Run.
-- Pode rodar de novo sem problema (não apaga nada).
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array['lista', 'notas'] loop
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

    -- Mesma regra do resto do app: da minha família E (do casal OU do meu perfil)
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_ver', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.pode_ver(escopo, familia_id))', t || '_ver', t);
    execute format('drop policy if exists %I on public.%I', t || '_inserir', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.pode_ver(escopo, familia_id))', t || '_inserir', t);
    execute format('drop policy if exists %I on public.%I', t || '_alterar', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.pode_ver(escopo, familia_id)) with check (public.pode_ver(escopo, familia_id))', t || '_alterar', t);
    execute format('drop policy if exists %I on public.%I', t || '_apagar', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.pode_ver(escopo, familia_id))', t || '_apagar', t);

    execute format('grant select, insert, update, delete on public.%I to authenticated', t);

    -- Tempo real: o que um põe na lista aparece na hora para o outro
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
