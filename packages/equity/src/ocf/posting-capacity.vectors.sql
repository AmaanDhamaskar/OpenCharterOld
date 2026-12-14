-- Run in one read-only transaction against PostgreSQL 17 with UTF-8 encoding.
begin read only;
with inputs (name, revision, position, source, payload) as (
  values
    ('compact', 1::bigint, 9, 'native', '{"object_type":"ISSUER","id":"short"}'::jsonb),
    ('revision', 10, 10, 'native', '{"object_type":"ISSUER","id":"short"}'::jsonb),
    ('escaped', 9223372036854775807, 250, 'external', jsonb_build_object(
      'id', repeat('é🐙' || chr(1) || chr(10) || chr(9) || '"' || chr(92), 1200),
      'object_type', 'TX_STOCK_ISSUANCE', 'quantity', '9007199254740993.0000000001',
      'comments', jsonb_build_array('ö', chr(8) || chr(12) || chr(13) || chr(31)),
      'example_integer', -9007199254740991::bigint
    ))
), sample_page as (
  select 'page' as name, case when i = 251 then 2::bigint else 1::bigint end as revision,
    case when i = 251 then 1 else i end as position,
    case when i = 251 then 'native' else 'external' end as source,
    case when i = 1 then '{"object_type":"ISSUER","id":"fixture-issuer","legal_name":"Example Issuer","country_of_formation":"US","formation_date":"2024-02-29"}'::jsonb
      else jsonb_build_object('object_type', 'STAKEHOLDER', 'id', 'holder-' || i,
        'name', jsonb_build_object('legal_name', 'Example Holder'), 'stakeholder_type', 'INSTITUTION') end as payload
  from generate_series(1, 251) as page(i)
), projected as (
  select name, row_to_json(row)::text as wire, revision
  from (select * from inputs union all select * from sample_page) as data
  cross join lateral (
    select '00000000-0000-0000-0000-000000000001'::uuid as company_id,
      '00000000-0000-0000-0000-000000000000'::uuid as id,
      revision::text as ledger_revision, position, source,
      payload ->> 'object_type' as object_type, payload ->> 'id' as ocf_id, payload
  ) as row
), cases as (
  select * from projected
  union all
  select 'page_first', wire, revision from projected where name = 'page' and revision = 1
)
select name, sum(octet_length(wire))::bigint,
  case when name in ('page', 'page_first')
    then sum(octet_length(wire)) + 2 * count(*) + 2 * count(distinct revision) end
from cases
group by name
order by name;
rollback;
