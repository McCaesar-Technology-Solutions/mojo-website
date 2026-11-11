-- Behavior checks for the media and amenity migrations on the disposable database.
-- Superuser setup rows are allowed; the RPCs still require an admin JWT claim.

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'admin@example.test');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000aa';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', false);

insert into public.properties (id, slug, title, type, city)
values ('10000000-0000-0000-0000-0000000000aa', 'migration-check', 'Migration check', 'Apartment', 'Accra');

insert into public.property_media (id, property_id, url, storage_path, is_cover)
values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000aa', 'https://example.test/a', 'a.jpg', true),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000aa', 'https://example.test/b', 'b.jpg', false);

do $$
begin
  begin
    insert into public.property_media (property_id, url, is_cover)
    values ('10000000-0000-0000-0000-0000000000aa', 'https://example.test/c', true);
    raise exception 'second cover was accepted';
  exception
    when unique_violation then
      null;
  end;
end $$;

select public.set_property_cover(
  '10000000-0000-0000-0000-0000000000aa',
  '30000000-0000-0000-0000-000000000002'
);

do $$
begin
  if (select count(*) from public.property_media where property_id = '10000000-0000-0000-0000-0000000000aa' and is_cover) <> 1 then
    raise exception 'cover swap did not leave exactly one cover';
  end if;
  if not exists (
    select 1 from public.property_media
    where id = '30000000-0000-0000-0000-000000000002' and is_cover
  ) then
    raise exception 'requested photo is not the cover';
  end if;
end $$;

insert into public.amenities (id, label) values ('40000000-0000-0000-0000-000000000001', 'Migration pool');
select public.replace_property_amenities(
  '10000000-0000-0000-0000-0000000000aa',
  array['40000000-0000-0000-0000-000000000001']::uuid[]
);

do $$
begin
  begin
    delete from public.amenities where id = '40000000-0000-0000-0000-000000000001';
    raise exception 'assigned amenity was deleted';
  exception
    when foreign_key_violation then
      null;
  end;
end $$;

select public.replace_property_amenities(
  '10000000-0000-0000-0000-0000000000aa',
  array[]::uuid[]
);
delete from public.amenities where id = '40000000-0000-0000-0000-000000000001';
