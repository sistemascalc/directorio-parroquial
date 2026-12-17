-- Directorio Parroquial 1.3.5
-- Desactiva definitivamente la fusión automática de parroquias por domicilio.
begin;

drop index if exists public.directory_unique_address;

create or replace function public.directory_apply(
  p_op_id uuid, p_kind text, p_id text, p_patch jsonb,
  p_deleted boolean default false, p_base timestamptz default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); existing public.directory_records;
  proposed jsonb; answer jsonb; stamp timestamptz; key text;
  rows_out jsonb;
begin
  if who is null then raise exception 'Autenticación requerida'; end if;
  if p_kind not in ('parishes','addresses') or p_id is null or p_id !~ '^[a-zA-Z0-9_-]{1,160}$'
    or p_patch is null or jsonb_typeof(p_patch)<>'object' or octet_length(p_patch::text)>200000
    or p_deleted is null or p_op_id is null then raise exception 'Operación inválida'; end if;

  perform pg_advisory_xact_lock(hashtextextended(who::text,0));

  select result into answer
    from public.directory_operations
    where owner=who and op_id=p_op_id;
  if found then return answer; end if;

  select * into existing
    from public.directory_records
    where owner=who and kind=p_kind and id=p_id;

  proposed:=coalesce(existing.data,'{}') || (p_patch-'id') || jsonb_build_object('id',p_id);
  stamp:=greatest(clock_timestamp(),coalesce(existing.updated_at,'1970-01-01')+interval '1 microsecond');

  if existing.id is not null
     and not p_deleted
     and existing.deleted_at is null
     and existing.data @> (p_patch-'id'-'_syncUpdatedAt') then
    answer:=jsonb_build_object('rows',jsonb_build_array(to_jsonb(existing)),'conflict',false);
  elsif existing.id is not null
     and (existing.deleted_at is not null or (not p_deleted and p_base is distinct from existing.updated_at)) then
    if p_deleted and existing.deleted_at is not null then
      answer:=jsonb_build_object('rows',jsonb_build_array(to_jsonb(existing)),'conflict',false);
    else
      insert into public.directory_conflicts(owner,kind,record_id,proposed,current_record)
        values(who,p_kind,p_id,proposed,to_jsonb(existing));
      answer:=jsonb_build_object('rows',jsonb_build_array(to_jsonb(existing)),'conflict',true);
    end if;
  else
    key:=public.directory_address_key(p_kind,proposed);

    insert into public.directory_records(owner,kind,id,data,address_key,updated_at,deleted_at,merged_into)
      values(who,p_kind,p_id,proposed,key,stamp,case when p_deleted then stamp end,null)
      on conflict(owner,kind,id) do update set
        data=excluded.data,
        address_key=excluded.address_key,
        updated_at=excluded.updated_at,
        deleted_at=excluded.deleted_at,
        merged_into=null
      returning * into existing;

    rows_out:=jsonb_build_array(to_jsonb(existing));
    answer:=jsonb_build_object('rows',rows_out,'conflict',false);
  end if;

  insert into public.directory_operations(owner,op_id,result)
    values(who,p_op_id,answer);

  return answer;
end $$;

create or replace function public.directory_schema_version()
returns integer language sql stable security definer set search_path='' as 'select 2';
revoke all on function public.directory_schema_version() from public,anon;
grant execute on function public.directory_schema_version() to authenticated;

revoke all on function public.directory_apply(uuid,text,text,jsonb,boolean,timestamptz) from public,anon;
grant execute on function public.directory_apply(uuid,text,text,jsonb,boolean,timestamptz) to authenticated;

-- Limpia alias de fusiones antiguas sin borrar registros.
update public.directory_records
set merged_into=null
where kind='parishes' and merged_into is not null;

commit;
