-- CP-A05.4 synthetic listings only. Identified by id prefix a0540000-0000-4000-8000-.
insert into public.properties (
  id, slug, title, type, status, booking_mode, city, description
) values
  (
    'a0540000-0000-4000-8000-000000000101',
    'cp-a05-4-synthetic-a',
    'CP-A05.4 Synthetic Listing A',
    'Hotel',
    'published',
    'request',
    'Accra',
    'Isolated category-map handshake listing. Not guest inventory.'
  ),
  (
    'a0540000-0000-4000-8000-000000000102',
    'cp-a05-4-synthetic-b',
    'CP-A05.4 Synthetic Listing B',
    'Hotel',
    'published',
    'request',
    'Accra',
    'Isolated category-map handshake listing. Not guest inventory.'
  )
on conflict (id) do nothing;

insert into public.property_pricing (property_id, nightly_rate, cleaning_fee, service_fee_rate)
values
  ('a0540000-0000-4000-8000-000000000101', 100, 0, 0.046875),
  ('a0540000-0000-4000-8000-000000000102', 100, 0, 0.046875)
on conflict (property_id) do nothing;
