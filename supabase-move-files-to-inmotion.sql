-- ============================================================
-- Point every saved file link at the InMotion server instead of Supabase
-- Storage. Run this ONLY after the exported files are on the server and
-- you've opened one of them in the browser at its new address
-- (see inmotion/README.md, step 6).
--
-- It looks in every text, jsonb and text[] column of the public schema
-- (attachments, comments, avatars, backgrounds, logos, screenshots…), so
-- nothing is missed. Each file keeps its path; only the start of the link
-- changes. Change new_base below if you used a different address.
-- ============================================================
do $$
declare
  old_base text := 'https://cvoacnawebiaribihdtv.supabase.co/storage/v1/object/public/task-images/';
  new_base text := 'https://files.palmerindustries.com/files/';
  col record;
  n bigint;
begin
  for col in
    select c.table_name, c.column_name, c.data_type
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.data_type in ('text', 'character varying', 'jsonb', 'ARRAY')
      and (c.data_type <> 'ARRAY' or c.udt_name = '_text')
  loop
    execute format(
      'update public.%I set %I = replace(%I::text, %L, %L)::%s where %I::text like %L',
      col.table_name, col.column_name, col.column_name, old_base, new_base,
      case col.data_type when 'jsonb' then 'jsonb' when 'ARRAY' then 'text[]' else 'text' end,
      col.column_name, '%' || old_base || '%'
    );
    get diagnostics n = row_count;
    if n > 0 then raise notice '%.%: % rows', col.table_name, col.column_name, n; end if;
  end loop;
end $$;
