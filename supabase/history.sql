-- Apply once as the project owner. Set the writer's password separately.
begin;

create role notebriefer_writer login noinherit;

create table public.summary_history (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    file_name text not null check (char_length(file_name) between 1 and 512),
    notes text not null check (length(trim(notes)) > 0),
    summary text not null check (length(trim(summary)) > 0),
    created_at timestamptz not null default now()
);

create index summary_history_by_user
    on public.summary_history (user_id, created_at desc, id desc);

alter table public.summary_history enable row level security;
revoke all on public.summary_history from public, anon, authenticated, notebriefer_writer;
grant usage on schema public to notebriefer_writer;
grant insert (id, user_id, file_name, notes, summary) on public.summary_history to notebriefer_writer;
grant select, delete on public.summary_history to authenticated;

create policy "Server saves completed summaries" on public.summary_history
    for insert to notebriefer_writer with check (true);
create policy "Read own history" on public.summary_history
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Delete own history" on public.summary_history
    for delete to authenticated using ((select auth.uid()) = user_id);

commit;
