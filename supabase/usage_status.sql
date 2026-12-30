-- Run after rate_limits.sql. Reading usage never reserves a generation attempt.
begin;

create function notebriefer.usage_status(account_id uuid)
returns table (daily_limit integer, remaining integer, refill_seconds integer, cooldown_seconds integer)
language sql stable security definer set search_path = ''
as $$
    with recent as (
        select attempt
        from notebriefer.summary_usage as usage
        cross join unnest(usage.attempts) as attempt
        where usage.user_id = account_id
          and attempt > statement_timestamp() - interval '24 hours'
    )
    select 5, 5 - count(*)::integer,
        coalesce(ceil(extract(epoch from min(attempt) + interval '24 hours' - statement_timestamp()))::integer, 0),
        greatest(0, ceil(extract(epoch from max(attempt) + interval '30 seconds' - statement_timestamp()))::integer)
    from recent;
$$;

revoke all on function notebriefer.usage_status(uuid) from public, anon, authenticated;
grant execute on function notebriefer.usage_status(uuid) to notebriefer_writer;
commit;
