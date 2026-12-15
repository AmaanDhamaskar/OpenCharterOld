-- Read-only synthetic known answers. Run after the posting and proposal migrations
-- inside the rollback transaction described in docs/equity-proposal-identity.md.
with fixture as (
  select
    '10000000-0000-4000-8000-000000000001'::uuid as company_id,
    '20000000-0000-4000-8000-000000000001'::uuid as request_id,
    '30000000-0000-4000-8000-000000000001'::uuid as submission_id,
    '40000000-0000-4000-8000-000000000001'::uuid as actor_id,
    '50000000-0000-4000-8000-000000000001'::uuid as membership_id,
    '2024-02-29T23:59:59.000007+05:30'::timestamptz as membership_at,
    '2026-12-14T01:02:03.456789Z'::timestamptz as proposed_at,
    9007199254740993::bigint as revision,
    $ocf$[
      {"id":"issuance","object_type":"TX_STOCK_ISSUANCE","date":"2026-12-14",
       "security_id":"security","custom_id":"certificate","stakeholder_id":"holder",
       "stock_class_id":"common","share_price":{"amount":"1.2300","currency":"USD"},
       "quantity":"9007199254740993.1250","stock_legend_ids":[],"security_law_exemptions":[],
       "comments":["Quote \" slash / backslash \\ newline\n\t\r\b\f\u001f","é e\u0301 😀\u2028\u2029"]},
      {"id":"holder","object_type":"STAKEHOLDER",
       "stakeholder_type":"INSTITUTION","name":{"legal_name":"Synthetic Holder"}}
    ]$ocf$::jsonb as objects,
    $links$[
      {"transaction_id":"issuance","kind":"instrument","document_id":"60000000-0000-4000-8000-000000000001",
       "document_version_id":"70000000-0000-4000-8000-000000000001"},
      {"kind":"consent","document_id":"60000000-0000-4000-8000-000000000002",
       "transaction_id":"issuance","document_version_id":"70000000-0000-4000-8000-000000000002"}
    ]$links$::jsonb as evidence,
    '{"id":"issuer","object_type":"ISSUER","legal_name":"Synthetic Issuer",
      "formation_date":"2020-01-01","country_of_formation":"US",
      "country_subdivision_of_formation":"DE"}'::jsonb as issuer,
    jsonb_build_object(
      'ocf_version', '1.2.1', 'issuer_id', 'issuer', 'package_sha256', repeat('ab', 32),
      'as_of', '2026-12-14', 'generated_at', '2026-12-14T06:07:08.9000+00:00',
      'comments', jsonb_build_array('First', 'Second')
    ) as import_context
), boundary_comments as (
  select
    jsonb_agg(repeat('x', 16384)) || to_jsonb(repeat('x', 16056)) as native_comments,
    jsonb_agg(repeat('x', 16384)) filter (where n <= 150) as file_comments
  from generate_series(1, 255) as series(n)
), boundary_cases(label, intent, payload, context) as (
  select 'native_text_limit', 'post_native', jsonb_set(objects, '{0,comments}', native_comments), null::jsonb
  from fixture cross join boundary_comments
  union all
  select 'multi_file_import', 'import_ocf',
    jsonb_build_array(issuer, jsonb_set(objects->0, '{comments}', file_comments),
      jsonb_set(objects->1, '{comments}', file_comments)),
    (import_context - 'comments') || jsonb_build_object(
      'package_sha256', '90c29936f761987f05c92cdd7642374998fdae024c67294a060b9801b9758c90'
    )
  from fixture cross join boundary_comments
), cases(label) as (
  values ('native'), ('company'), ('request'), ('submission'), ('actor'),
    ('membership'), ('grant_time'), ('proposal_time'), ('negative_epoch'), ('whole_epoch'), ('revision'),
    ('object_order'), ('decimal'), ('evidence'), ('evidence_order'), ('no_evidence'),
    ('import'), ('native_import_objects'), ('no_comments'), ('import_context'), ('jsonb_keys'),
    ('plain_integer'), ('scaled_integer')
), batches as (
  select label, request_id, submission_id, actor_id, membership_id, membership_at, proposed_at,
    case label
      when 'evidence' then jsonb_set(evidence, '{0,document_version_id}', '"70000000-0000-4000-8000-000000000003"')
      when 'evidence_order' then jsonb_build_array(evidence->1, evidence->0)
      when 'no_evidence' then '[]'
      else evidence
    end as links,
    case label
      when 'import' then import_context
      when 'no_comments' then import_context - 'comments'
      when 'import_context' then jsonb_set(import_context, '{package_sha256}', to_jsonb(repeat('ac', 32)))
    end as context,
    opencharter_private.equity_batch_sha256(
      case label when 'company' then '10000000-0000-4000-8000-000000000002' else company_id end,
      case when label in ('import', 'no_comments', 'import_context') then 'import_ocf' else 'post_native' end,
      case label when 'revision' then 9223372036854775806 when 'whole_epoch' then 0 else revision end,
      case
        when label = 'object_order' then jsonb_build_array(objects->1, objects->0)
        when label = 'decimal' then jsonb_set(objects, '{0,share_price,amount}', '"1.23"')
        when label in ('import', 'native_import_objects', 'no_comments', 'import_context')
          then jsonb_build_array(issuer) || objects
        -- Serializer-only edge cases, beyond the official OCF object schemas.
        when label = 'jsonb_keys' then
          objects || $keys$[{"":null,"10":true,"2":-9007199254740991,"01":9007199254740991,
                              "é":false,"aa":[],"z":{},"𐀀":1,"":2,"a\n":3}]$keys$::jsonb
        when label = 'plain_integer' then objects || '[{"value":2}]'::jsonb
        when label = 'scaled_integer' then objects || '[{"value":2.0}]'::jsonb
        else objects
      end
    ) as batch
  from fixture cross join cases
  union all
  select label, request_id, submission_id, actor_id, membership_id, membership_at, proposed_at,
    '[]'::jsonb, context,
    opencharter_private.equity_batch_sha256(company_id, intent, revision, payload)
  from fixture cross join boundary_cases
  cross join lateral opencharter_private.check_equity_proposal_input(
    company_id, intent, payload, '[]'::jsonb, context
  )
)
select label, encode(batch, 'hex'), encode(opencharter_private.equity_review_sha256(
  case label when 'request' then '20000000-0000-4000-8000-000000000002' else request_id end,
  case label when 'submission' then '30000000-0000-4000-8000-000000000002' else submission_id end,
  case label when 'actor' then '40000000-0000-4000-8000-000000000002' else actor_id end,
  case label when 'membership' then '50000000-0000-4000-8000-000000000002' else membership_id end,
  case label
    when 'grant_time' then membership_at + interval '1 microsecond'
    when 'negative_epoch' then '1969-12-31T23:59:59.999999Z'
    when 'whole_epoch' then '1970-01-01T00:00:00Z'
    else membership_at
  end,
  case label when 'proposal_time' then proposed_at + interval '1 microsecond' else proposed_at end,
  batch, links, context
), 'hex')
from batches order by label;
