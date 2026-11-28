-- SeeMyRisks: run once in Supabase → SQL Editor → New query → Run.
-- Creates a private table of saved reports. Row-level security makes each
-- person's reports readable and deletable by that person only.

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  label       text,
  paste       text check (char_length(paste) <= 60000),
  settings    jsonb,
  nlv_text    text,
  wipe_text   text
);

alter table public.reports enable row level security;

drop policy if exists "read own reports"   on public.reports;
drop policy if exists "add own reports"    on public.reports;
drop policy if exists "delete own reports" on public.reports;

create policy "read own reports"   on public.reports for select to authenticated using (user_id = auth.uid());
create policy "add own reports"    on public.reports for insert to authenticated with check (user_id = auth.uid());
create policy "delete own reports" on public.reports for delete to authenticated using (user_id = auth.uid());

-- Only signed-in users may use this table through the website (and RLS limits them to their own rows).
-- Needed because "Grant API access to new tables automatically" was left off.
revoke all on public.reports from anon;
grant select, insert, delete on public.reports to authenticated;

create index if not exists reports_user_created on public.reports (user_id, created_at desc);

-- Lets a signed-in person delete their own account (and, by cascade, all their reports).
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
