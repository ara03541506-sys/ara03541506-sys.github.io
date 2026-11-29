-- Apply after publishing the app that no longer requests the removed field.
-- Raw submissions and existing average/median values are preserved.
begin;

create or replace function public.refresh_shoe_lifespan_stat(target_model_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  calculated record;
  model_name text;
begin
  select canonical_name
    into model_name
    from public.shoe_models
   where id = target_model_id;

  if model_name is null then return; end if;

  with accepted as (
    select distance_km::numeric as distance_km,
           contributor_hash
      from public.shoe_lifespan_submissions
     where shoe_model_id = target_model_id
       and status = 'accepted'
  )
  select count(*)::integer as sample_count,
         count(distinct contributor_hash)::integer as contributor_count,
         round(avg(distance_km), 1) as average_km,
         round((percentile_cont(0.5) within group (order by distance_km))::numeric, 1) as median_km,
         round(min(distance_km), 1) as minimum_km,
         round(max(distance_km), 1) as maximum_km
    into calculated
    from accepted;

  -- Publish from the first accepted record, including repeat contributors.
  if calculated.sample_count < 1 then
    update public.shoe_lifespan_stats
       set is_public = false,
           updated_at = now()
     where shoe_model_id = target_model_id;
    return;
  end if;

  insert into public.shoe_lifespan_stats (
    shoe_model_id,
    shoe_name,
    sample_count,
    contributor_count,
    average_km,
    median_km,
    minimum_km,
    maximum_km,
    is_public,
    updated_at
  ) values (
    target_model_id,
    model_name,
    calculated.sample_count,
    calculated.contributor_count,
    calculated.average_km,
    calculated.median_km,
    calculated.minimum_km,
    calculated.maximum_km,
    calculated.sample_count >= 1,
    now()
  )
  on conflict (shoe_model_id) do update set
    shoe_name = excluded.shoe_name,
    sample_count = excluded.sample_count,
    contributor_count = excluded.contributor_count,
    average_km = excluded.average_km,
    median_km = excluded.median_km,
    minimum_km = excluded.minimum_km,
    maximum_km = excluded.maximum_km,
    is_public = excluded.is_public,
    updated_at = excluded.updated_at;
end;
$$;

revoke execute on function public.refresh_shoe_lifespan_stat(uuid)
  from public, anon, authenticated;

alter table public.shoe_lifespan_stats
  drop column if exists trimmed_average_km;

notify pgrst, 'reload schema';
commit;
