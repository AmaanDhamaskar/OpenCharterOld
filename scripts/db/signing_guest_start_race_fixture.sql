-- Only loaded into the disposable T93 cluster, where sessions share these fixtures.
create schema signing_guest_start_race;

create function signing_guest_start_race.company(p_scenario text)
returns uuid language sql immutable as $$
  select md5('signing guest start race ' || p_scenario)::uuid;
$$;

create function signing_guest_start_race.flow(p_slot integer)
returns uuid language sql immutable as $$
  select ('15600000-0000-4000-8000-' || lpad(p_slot::text, 12, '0'))::uuid;
$$;

create function signing_guest_start_race.clock_ms()
returns bigint language sql volatile as $$
  select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

create function signing_guest_start_race.create_start(
  p_scenario text, p_slot integer, p_expires bigint default null
)
returns void language plpgsql as $$
declare
  company uuid := signing_guest_start_race.company(p_scenario);
  flow uuid := signing_guest_start_race.flow(p_slot);
  origin constant text := 'https://signing.example.test';
  family text := case when p_scenario = 'away' then 'viewer' else 'signer' end;
  expires bigint := coalesce(p_expires, signing_guest_start_race.clock_ms() + 900000);
  issued bigint := expires - 900000;
  proofs text[];
begin
  select array_agg(rpad(to_hex(p_slot * 5 + n), 43, 'A') order by n)
    into proofs from generate_series(1, 5) as g(n);
  perform opencharter_private.create_signing_guest_start(company, origin, family, flow, 7,
    jsonb_build_object(
      'binding', jsonb_build_object(
        'companyId', company, 'origin', origin, 'family', family, 'flowId', flow,
        'keyGeneration', 7, 'bindingGeneration', 1, 'startedAt', issued, 'expiresAt', expires,
        'cookieVerifier', proofs[1], 'tabVerifier', proofs[2]
      ),
      'current', jsonb_build_object(
        'context', jsonb_build_object(
          'stage', 'redeem', 'flowId', flow, 'generation', 1, 'issuedAt', issued, 'expiresAt', expires
        ),
        'redeem', proofs[3], 'continue', proofs[4], 'logout', proofs[5]
      )
    )
  );
end;
$$;

create function signing_guest_start_race.denies_start(
  p_scenario text, p_slot integer, p_state text, p_message text, p_expires bigint default null
)
returns boolean language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
  failure_constraint text;
begin
  perform signing_guest_start_race.create_start(p_scenario, p_slot, p_expires);
  return false;
exception when others then
  get stacked diagnostics failure_message = message_text, failure_detail = pg_exception_detail,
    failure_hint = pg_exception_hint, failure_constraint = constraint_name;
  return sqlstate = p_state and failure_message = p_message
    and failure_detail = '' and failure_hint = '' and failure_constraint = '';
end;
$$;

create function signing_guest_start_race.matches_state(
  p_scenario text, p_slots integer[], p_live integer
)
returns boolean language sql as $$
  select coalesce(array_agg(flow_id order by flow_id), array[]::uuid[]) =
    array(select signing_guest_start_race.flow(slot) from unnest(p_slots) as g(slot) order by slot)
    and count(*) filter (where expires_at_ms > signing_guest_start_race.clock_ms()) = p_live
  from opencharter_private.signing_guest_starts
  where company_id = signing_guest_start_race.company(p_scenario);
$$;

insert into public.companies (id, name)
select signing_guest_start_race.company(scenario), 'Fictional Guest Start Race ' || scenario
from unnest(array['live-commit', 'live-rollback', 'expiry', 'retained-commit', 'retained-rollback', 'away'])
  as cases(scenario);

do $fixture$
declare
  scenario text;
  expiry bigint;
  slot integer;
begin
  foreach scenario in array array['live-commit', 'live-rollback'] loop
    for slot in 1..15 loop
      perform signing_guest_start_race.create_start(scenario, slot);
    end loop;
  end loop;

  -- Fix the relative order of already aged starts while admitting every fixture
  -- through the real guard with its full fifteen-minute binding window.
  expiry := signing_guest_start_race.clock_ms() + 3000;
  foreach scenario in array array['retained-commit', 'retained-rollback'] loop
    for slot in 1..16 loop
      perform signing_guest_start_race.create_start(scenario, slot,
        expiry - case when slot >= 13 then 500 else 0 end);
    end loop;
  end loop;
  perform signing_guest_start_race.create_start('away', 1, expiry - 750);
  perform signing_guest_start_race.create_start('away', 2);
  perform pg_sleep_until(to_timestamp(expiry / 1000.0));

  expiry := signing_guest_start_race.clock_ms() + 3000;
  foreach scenario in array array['retained-commit', 'retained-rollback'] loop
    for slot in 17..24 loop
      perform signing_guest_start_race.create_start(scenario, slot, expiry);
    end loop;
    for slot in 25..32 loop
      perform signing_guest_start_race.create_start(scenario, slot);
    end loop;
  end loop;
  perform pg_sleep_until(to_timestamp(expiry / 1000.0));
end;
$fixture$;

-- The worker harness binds the independently selected coordinates and only the
-- durable projection. A capacity rejection must have fixed, data-free diagnostics.
create function signing_guest_start_race.submit_worker_start(
  p_company uuid, p_family text, p_flow uuid, p_durable jsonb, p_full boolean
)
returns boolean language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
  failure_constraint text;
begin
  perform opencharter_private.create_signing_guest_start(
    p_company, 'https://signing.example.test', p_family, p_flow, 7, p_durable
  );
  return not p_full;
exception when sqlstate 'OC156' then
  get stacked diagnostics failure_message = message_text, failure_detail = pg_exception_detail,
    failure_hint = pg_exception_hint, failure_constraint = constraint_name;
  return p_full and failure_message = 'Signing guest start capacity reached'
    and failure_detail = '' and failure_hint = '' and failure_constraint = '';
end;
$$;

create function signing_guest_start_race.read_worker_start(p_company uuid, p_flow uuid)
returns jsonb language plpgsql as $$
declare
  stored opencharter_private.signing_guest_starts%rowtype;
  durable jsonb;
begin
  perform 1 from public.companies where id = p_company for update;
  if not found then
    raise exception 'Missing guest start fixture company';
  end if;

  select * into stored
  from opencharter_private.signing_guest_starts
  where company_id = p_company and flow_id = p_flow
  for update;
  if found then
    durable := jsonb_build_object(
      'binding', jsonb_build_object(
        'companyId', stored.company_id, 'origin', stored.origin, 'family', stored.family,
        'flowId', stored.flow_id, 'keyGeneration', stored.key_generation,
        'bindingGeneration', stored.binding_generation, 'startedAt', stored.started_at_ms,
        'expiresAt', stored.expires_at_ms, 'cookieVerifier', stored.cookie_verifier,
        'tabVerifier', stored.tab_verifier
      ),
      'current', jsonb_build_object(
        'context', jsonb_build_object(
          'stage', 'redeem', 'flowId', stored.flow_id, 'generation', stored.command_generation,
          'issuedAt', stored.started_at_ms, 'expiresAt', stored.expires_at_ms
        ),
        'redeem', stored.redeem_verifier, 'continue', stored.continue_verifier,
        'logout', stored.logout_verifier
      )
    );
  end if;
  return jsonb_build_object('durable', durable, 'checkedAt', signing_guest_start_race.clock_ms());
end;
$$;
