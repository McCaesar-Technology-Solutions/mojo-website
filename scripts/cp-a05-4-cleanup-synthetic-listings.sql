-- CP-A05.4 cleanup: only rows tagged with the synthetic id prefix.
delete from public.listing_category_maps
where property_id in (
  'a0540000-0000-4000-8000-000000000101',
  'a0540000-0000-4000-8000-000000000102'
)
or pms_hotel_id = 'a0540000-0000-4000-8000-000000000002';

delete from public.property_pricing
where property_id in (
  'a0540000-0000-4000-8000-000000000101',
  'a0540000-0000-4000-8000-000000000102'
);

delete from public.properties
where id in (
  'a0540000-0000-4000-8000-000000000101',
  'a0540000-0000-4000-8000-000000000102'
);
