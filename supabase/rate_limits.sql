-- Run once after history.sql. One small row per account, separate from deletable history.
begin;

create schema notebriefer;
revoke all on schema notebriefer from public, anon, authenticated;
grant usage on schema notebriefer to notebriefer_writer;

create table notebriefer.summary_usage (
    user_id uuid primary key references auth.users(id) on delete cascade,
    attempts timestamptz[] not null default '{}'
);
revoke all on notebriefer.summary_usage from public, anon, authenticated, notebriefer_writer;

-- Reserve an attempt before calling Gemini. Only this function can change the counter.
create function notebriefer.reserve_summary(account_id uuid)
returns table (retry_seconds integer, remaining integer)
language plpgsql security definer set search_path = ''
as $$
declare
    daily_limit constant integer := 5;
    cooldown constant interval := interval '30 seconds';
    recent timestamptz[];
    checked_at timestamptz;
    next_allowed timestamptz;
begin
    insert into notebriefer.summary_usage (user_id) values (account_id)
        on conflict (user_id) do nothing;

    -- Serialize requests from the same account, even on different servers.
    select attempts into recent from notebriefer.summary_usage
        where user_id = account_id for update;
    checked_at := clock_timestamp();
    recent := array(select t from unnest(recent) as t
        where t > checked_at - interval '24 hours' order by t);

    remaining := daily_limit - cardinality(recent);
    next_allowed := recent[cardinality(recent)] + cooldown;
    if remaining <= 0 then
        next_allowed := greatest(next_allowed, recent[1] + interval '24 hours');
    end if;

    if next_allowed > checked_at then
        retry_seconds := ceil(extract(epoch from next_allowed - checked_at));
    else
        update notebriefer.summary_usage set attempts = array_append(recent, checked_at)
            where user_id = account_id;
        remaining := remaining - 1;
        retry_seconds := 0;
    end if;
    return next;
end;
$$;

revoke all on function notebriefer.reserve_summary(uuid) from public, anon, authenticated;
grant execute on function notebriefer.reserve_summary(uuid) to notebriefer_writer;
commit;
