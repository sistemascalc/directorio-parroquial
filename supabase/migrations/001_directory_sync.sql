-- Ejecutar como administrador en Supabase SQL Editor. No contiene credenciales.
begin;
create table if not exists public.directory_records (
  owner uuid not null references auth.users(id),
  kind text not null check(kind in ('parishes','addresses')),
  id text not null check(id ~ '^[a-zA-Z0-9_-]{1,160}$'),
  data jsonb not null check(jsonb_typeof(data)='object'),
  address_key text not null default '',
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  merged_into text,
  primary key(owner,kind,id)
);
create unique index if not exists directory_unique_address
  on public.directory_records(owner,kind,address_key) where deleted_at is null and address_key<>'';
create table if not exists public.directory_operations (
  owner uuid not null references auth.users(id), op_id uuid not null,
  result jsonb not null, created_at timestamptz not null default clock_timestamp(),
  primary key(owner,op_id)
);
create table if not exists public.directory_conflicts (
  id bigint generated always as identity primary key, owner uuid not null references auth.users(id),
  kind text not null, record_id text not null, proposed jsonb not null, current_record jsonb,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.directory_records enable row level security;
alter table public.directory_operations enable row level security;
alter table public.directory_conflicts enable row level security;
revoke all on public.directory_records, public.directory_operations, public.directory_conflicts from anon, authenticated;
grant select on public.directory_records, public.directory_conflicts to authenticated;
drop policy if exists directory_read on public.directory_records;
create policy directory_read on public.directory_records for select to authenticated using(owner=(select auth.uid()));
drop policy if exists directory_conflicts_read on public.directory_conflicts;
create policy directory_conflicts_read on public.directory_conflicts for select to authenticated using(owner=(select auth.uid()));

create or replace function public.directory_address_key(p_kind text, p_data jsonb)
returns text language plpgsql immutable set search_path='' as $$
declare s text; original text; parts text[]; t text; result text[] := '{}';
begin
  s:=lower(coalesce(p_data->>case when p_kind='parishes' then 'address' else 'fullAddress' end,''));
  original:=s;
  s:=normalize(s,NFD);
  s:=regexp_replace(s,U&'[\0300-\036f]','','g');
  s:=regexp_replace(s,'n\s*[°º]',' ','g');
  s:=regexp_replace(s,'\mc\s*\.\s*p\s*\.?',' cp ','g');
  s:=trim(regexp_replace(s,'[^a-z0-9]+',' ','g'));
  parts:=regexp_split_to_array(s,'\s+');
  foreach t in array parts loop
    t:=case t when 'avenida' then 'av' when 'colonia' then 'col' when 'numero' then '' when 'num' then '' when 'nro' then '' when 'no' then '' else t end;
    if t<>'' then result:=array_append(result,t); end if;
  end loop;
  s:=array_to_string(result,' ');
  s:=regexp_replace(s,'\mcp\s*[0-9]{5}\M','','g');
  if original ~ E'[,\n]' then s:=regexp_replace(s,'\s+[0-9]{5}$',''); end if;
  if p_kind='addresses' and trim(s)<>'' then
    return trim(s)||'|'||public.directory_address_key('parishes',jsonb_build_object('address',p_data->>'recipientName'))||'|'||coalesce(p_data->>'parishId','')||'|'||public.directory_address_key('parishes',jsonb_build_object('address',p_data->>'sector'));
  end if;
  return trim(s);
end $$;

update public.directory_records set address_key=public.directory_address_key(kind,data) where kind='addresses';

create or replace function public.directory_apply(
  p_op_id uuid, p_kind text, p_id text, p_patch jsonb,
  p_deleted boolean default false, p_base timestamptz default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); existing public.directory_records; duplicate public.directory_records;
  proposed jsonb; answer jsonb; stamp timestamptz; key text; conflict boolean:=false;
  rows_out jsonb; missing jsonb;
begin
  if who is null then raise exception 'Autenticación requerida'; end if;
  if p_kind not in ('parishes','addresses') or p_id is null or p_id !~ '^[a-zA-Z0-9_-]{1,160}$'
    or p_patch is null or jsonb_typeof(p_patch)<>'object' or octet_length(p_patch::text)>200000
    or p_deleted is null or p_op_id is null then raise exception 'Operación inválida'; end if;
  -- Serialize writes for this directory, including address deduplication and replay receipts.
  perform pg_advisory_xact_lock(hashtextextended(who::text,0));
  select result into answer from public.directory_operations where owner=who and op_id=p_op_id;
  if found then return answer; end if;
  select * into existing from public.directory_records where owner=who and kind=p_kind and id=p_id;
  proposed:=coalesce(existing.data,'{}') || (p_patch-'id') || jsonb_build_object('id',p_id);
  stamp:=greatest(clock_timestamp(),coalesce(existing.updated_at,'1970-01-01')+interval '1 microsecond');
  -- Tombstones are sticky. An offline edit cannot resurrect an explicitly removed row.
  if existing.id is not null and not p_deleted and existing.deleted_at is null and existing.data @> (p_patch-'id'-'_syncUpdatedAt') then
    answer:=jsonb_build_object('rows',jsonb_build_array(to_jsonb(existing)),'conflict',false);
  elsif existing.id is not null and (existing.deleted_at is not null or (not p_deleted and p_base is distinct from existing.updated_at)) then
    if p_deleted and existing.deleted_at is not null then
      answer:=jsonb_build_object('rows',jsonb_build_array(to_jsonb(existing)),'conflict',false);
    else
      insert into public.directory_conflicts(owner,kind,record_id,proposed,current_record)
        values(who,p_kind,p_id,proposed,to_jsonb(existing));
      answer:=jsonb_build_object('rows',jsonb_build_array(to_jsonb(existing)),'conflict',true);
    end if;
  else
    key:=public.directory_address_key(p_kind,proposed);
    if not p_deleted and key<>'' then
      select * into duplicate from public.directory_records where owner=who and kind=p_kind and address_key=key and deleted_at is null and id<>p_id;
    end if;
    if duplicate.id is not null then
      -- Retain the canonical ID, fill only missing fields, and archive the complete proposal.
      select coalesce(jsonb_object_agg(e.key,e.value),'{}') into missing from jsonb_each(proposed-'id') e
        where not duplicate.data ? e.key or duplicate.data->e.key in ('null'::jsonb,'""'::jsonb);
      update public.directory_records set data=data||missing,updated_at=greatest(stamp,updated_at+interval '1 microsecond')
        where owner=who and kind=p_kind and id=duplicate.id returning * into duplicate;
      insert into public.directory_conflicts(owner,kind,record_id,proposed,current_record) values(who,p_kind,p_id,proposed,to_jsonb(duplicate));
      insert into public.directory_records(owner,kind,id,data,address_key,updated_at,deleted_at,merged_into)
        values(who,p_kind,p_id,proposed,key,stamp,stamp,duplicate.id)
        on conflict(owner,kind,id) do update set data=excluded.data,address_key=excluded.address_key,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,merged_into=excluded.merged_into
        returning * into existing;
      rows_out:=jsonb_build_array(to_jsonb(existing),to_jsonb(duplicate)); conflict:=true;
    else
      insert into public.directory_records(owner,kind,id,data,address_key,updated_at,deleted_at)
        values(who,p_kind,p_id,proposed,key,stamp,case when p_deleted then stamp end)
        on conflict(owner,kind,id) do update set data=excluded.data,address_key=excluded.address_key,updated_at=excluded.updated_at,deleted_at=excluded.deleted_at
        returning * into existing;
      rows_out:=jsonb_build_array(to_jsonb(existing));
    end if;
    answer:=jsonb_build_object('rows',rows_out,'conflict',conflict);
  end if;
  insert into public.directory_operations(owner,op_id,result) values(who,p_op_id,answer);
  return answer;
end $$;
revoke all on function public.directory_apply(uuid,text,text,jsonb,boolean,timestamptz) from public,anon;
grant execute on function public.directory_apply(uuid,text,text,jsonb,boolean,timestamptz) to authenticated;

-- Safe one-time migration of the previous shared snapshot. New clients merge local queues afterwards.
do $$
declare item record; k text; r jsonb; old_claim text;
begin
  if to_regclass('public.directorio_shared') is not null then
    for item in execute 'select owner,data from public.directorio_shared' loop
      if not exists(select 1 from public.directory_records where owner=item.owner) then
        old_claim:=current_setting('request.jwt.claim.sub',true);
        perform set_config('request.jwt.claim.sub',item.owner::text,true);
        foreach k in array array['parishes','addresses'] loop
          for r in select value from jsonb_array_elements(item.data->k) loop
            perform public.directory_apply(gen_random_uuid(),k,r->>'id',r,false,null);
          end loop;
        end loop;
        perform set_config('request.jwt.claim.sub',coalesce(old_claim,''),true);
      end if;
    end loop;
    -- Prevent old versions from silently continuing to write a separate directory.
    revoke insert,update,delete on public.directorio_shared from authenticated;
  end if;
end $$;
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(
    select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='directory_records'
  ) then alter publication supabase_realtime add table public.directory_records; end if;
end $$;
commit;
