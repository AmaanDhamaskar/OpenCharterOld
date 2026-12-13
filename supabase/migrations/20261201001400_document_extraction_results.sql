-- Validate the envelope framing without opening it or decoding the full payload.
create function opencharter_private.extraction_envelope_bytes(p_envelope jsonb)
returns integer
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  ciphertext text;
  encoded_bytes integer;
begin
  if jsonb_typeof(p_envelope) <> 'object' then
    return null;
  end if;
  if not (p_envelope ?& array['formatVersion', 'nonce', 'ciphertext', 'tag'])
    or p_envelope - array['formatVersion', 'nonce', 'ciphertext', 'tag'] <> '{}'::jsonb
    or p_envelope -> 'formatVersion' <> '1'::jsonb
    or jsonb_typeof(p_envelope -> 'nonce') <> 'string'
    or octet_length(p_envelope ->> 'nonce') <> 16
    or p_envelope ->> 'nonce' ~ '[^A-Za-z0-9_-]'
    or jsonb_typeof(p_envelope -> 'tag') <> 'string'
    or octet_length(p_envelope ->> 'tag') <> 22
    or p_envelope ->> 'tag' !~ '^[A-Za-z0-9_-]{21}[AQgw]$'
    or jsonb_typeof(p_envelope -> 'ciphertext') <> 'string' then
    return null;
  end if;

  ciphertext := p_envelope ->> 'ciphertext';
  encoded_bytes := octet_length(ciphertext);
  if encoded_bytes > 11184811 or encoded_bytes % 4 = 1 or ciphertext ~ '[^A-Za-z0-9_-]'
    or (encoded_bytes % 4 = 2 and right(ciphertext, 1) !~ '^[AQgw]$')
    or (encoded_bytes % 4 = 3 and right(ciphertext, 1) !~ '^[AEIMQUYcgkosw048]$') then
    return null;
  end if;
  return encoded_bytes * 3 / 4;
end;
$$;

create table public.document_extraction_results (
  company_id uuid not null,
  document_id uuid not null,
  document_version_id uuid not null,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  text_status text not null check (text_status in ('text', 'scanned')),
  page_count integer not null check (page_count between 1 and 256),
  proposal_count integer not null check (proposal_count between 0 and 128),
  text_envelope jsonb not null,
  suggestions_envelope jsonb not null,
  pdf_envelope jsonb,
  primary key (company_id, document_version_id),
  foreign key (company_id, document_version_id)
    references public.document_extraction_jobs (company_id, document_version_id),
  foreign key (company_id, document_id, document_version_id, created_by)
    references public.document_versions (company_id, document_id, id, created_by),
  check (text_status <> 'scanned' or proposal_count = 0),
  check (coalesce(opencharter_private.extraction_envelope_bytes(text_envelope) > 2, false)),
  check (coalesce(case when proposal_count = 0
    then opencharter_private.extraction_envelope_bytes(suggestions_envelope) = 2
    else opencharter_private.extraction_envelope_bytes(suggestions_envelope) > 2
  end, false)),
  check (pdf_envelope is null or coalesce(opencharter_private.extraction_envelope_bytes(pdf_envelope) > 0, false))
);

alter table public.document_extraction_results enable row level security;
revoke all on public.document_extraction_results from public, anon, authenticated, service_role;
create policy document_extraction_results_read on public.document_extraction_results
  for select to authenticated using (false);
create policy document_extraction_results_create on public.document_extraction_results
  for insert to authenticated with check (false);
create policy document_extraction_results_change on public.document_extraction_results
  for update to authenticated using (false) with check (false);
create policy document_extraction_results_remove on public.document_extraction_results
  for delete to authenticated using (false);

-- Row triggers also reject mutation by a future privileged procedure with write access.
create trigger document_extraction_results_append_only after update or delete on public.document_extraction_results
  for each row execute function opencharter_private.reject_history_mutation();
create trigger document_extraction_results_no_truncate before truncate on public.document_extraction_results
  for each statement execute function opencharter_private.reject_history_mutation();

create function public.read_document_extraction_source(
  p_company_id uuid, p_document_id uuid, p_version_id uuid, p_attempt integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  job public.document_extraction_jobs;
  receipt jsonb;
  accessed_at timestamptz;
begin
  job := opencharter_private.lock_document_extraction_attempt(p_company_id, p_document_id, p_version_id, p_attempt);

  select opencharter_private.vault_version_receipt(v) || jsonb_build_object(
    'content_sha256', v.content_sha256, 'encrypted_payload', v.encrypted_payload, 'wrapped_key', k.wrapped_key
  ) into receipt
  from public.document_versions as v
  join public.company_keys as k on k.company_id = v.company_id
  where v.company_id = job.company_id and v.document_id = job.document_id and v.id = job.document_version_id
    and v.created_by = job.created_by;
  if not found or job.lease_expires_at <= clock_timestamp() then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;

  accessed_at := clock_timestamp();
  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_at, updated_at, created_by)
  values (job.company_id, 'vault.document.read', 'document', job.document_id,
    jsonb_build_object('document_version_id', job.document_version_id, 'purpose', 'extraction', 'attempt', job.attempt),
    accessed_at, accessed_at, job.created_by);
  if not found then
    raise exception 'Vault access audit unavailable';
  end if;
  if job.lease_expires_at <= clock_timestamp() then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;

  return receipt;
end;
$$;

create function public.complete_document_extraction_job(
  p_company_id uuid, p_document_id uuid, p_version_id uuid, p_attempt integer,
  p_text_status text, p_page_count integer, p_proposal_count integer,
  p_text_envelope jsonb, p_suggestions_envelope jsonb, p_pdf_envelope jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  job public.document_extraction_jobs;
  source_media_type text;
  source_scope text;
  has_pdf boolean := p_pdf_envelope is not null;
  checked_at timestamptz;
begin
  if p_company_id is null or p_document_id is null or p_version_id is null
    or p_attempt is null or p_attempt not between 1 and 3 then
    raise exception 'Company, document, version and valid attempt are required' using errcode = '22023';
  end if;

  -- Lock across both states so concurrent identical requests see either the active job
  -- or its committed result under the same generation.
  select j.* into job from public.document_extraction_jobs as j
  where j.company_id = p_company_id and j.document_id = p_document_id and j.document_version_id = p_version_id
    and j.attempt = p_attempt and j.status in ('running', 'succeeded')
  for update;
  if not found then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;

  if job.status = 'succeeded' then
    if not opencharter_private.lock_extraction_source_authority(job) then
      raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
    end if;
    if not exists (
      select 1 from public.document_extraction_results as r
      where r.company_id = job.company_id and r.document_id = job.document_id and r.document_version_id = job.document_version_id
        and (r.text_status, r.page_count, r.proposal_count, r.text_envelope, r.suggestions_envelope, r.pdf_envelope)
          is not distinct from (p_text_status, p_page_count, p_proposal_count, p_text_envelope, p_suggestions_envelope, p_pdf_envelope)
    ) then
      raise exception 'Extraction result conflict' using errcode = '23505';
    end if;
  else
    job := opencharter_private.lock_document_extraction_attempt(p_company_id, p_document_id, p_version_id, p_attempt);

    select v.media_type, d.workspace_scope into source_media_type, source_scope
    from public.document_versions as v
    join public.documents as d on d.company_id = v.company_id and d.id = v.document_id
    where v.company_id = job.company_id and v.document_id = job.document_id and v.id = job.document_version_id
      and v.created_by = job.created_by and not d.privileged;
    if not found then
      raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
    end if;
    if source_media_type = 'application/pdf' then
      if has_pdf then
        raise exception 'Invalid extraction derivative set' using errcode = '22023';
      end if;
    elsif source_media_type in (
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ) then
      if not has_pdf then
        raise exception 'Invalid extraction derivative set' using errcode = '22023';
      end if;
    else
      raise exception 'Invalid extraction derivative set' using errcode = '22023';
    end if;

    checked_at := clock_timestamp();
    begin
      insert into public.document_extraction_results (
        company_id, document_id, document_version_id, created_by, created_at, updated_at,
        text_status, page_count, proposal_count, text_envelope, suggestions_envelope, pdf_envelope
      ) values (
        job.company_id, job.document_id, job.document_version_id, job.created_by, checked_at, checked_at,
        p_text_status, p_page_count, p_proposal_count, p_text_envelope, p_suggestions_envelope, p_pdf_envelope
      );
      if not found then
        raise exception 'Extraction result unavailable' using errcode = 'P0002';
      end if;
    exception
      when check_violation or not_null_violation then
        raise exception 'Invalid extraction result metadata or envelope' using errcode = '22023';
      when unique_violation then
        raise exception 'Extraction result conflict' using errcode = '23505';
    end;

    -- Validation and storage can consume lease time. Fence the success transition again.
    checked_at := clock_timestamp();
    update public.document_extraction_jobs
    set status = 'succeeded', lease_expires_at = null, last_error_code = null,
      finished_at = checked_at, updated_at = checked_at
    where company_id = job.company_id and document_id = job.document_id and document_version_id = job.document_version_id
      and status = 'running' and attempt = job.attempt and lease_expires_at > checked_at
    returning * into job;
    if not found then
      raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
    end if;

    insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
    values (job.company_id, 'vault.document.extraction_completed', source_scope, false,
      jsonb_build_object(
        'record_type', 'document_extraction', 'record_id', job.document_version_id,
        'source', jsonb_build_object('document_id', job.document_id, 'document_version_id', job.document_version_id),
        'before', jsonb_build_object('status', 'running'),
        'after', jsonb_build_object('status', 'succeeded', 'text_status', p_text_status,
          'page_count', p_page_count, 'proposal_count', p_proposal_count, 'has_pdf', has_pdf)
      ), checked_at, checked_at, job.created_by);
    if not found then
      raise exception 'Extraction event unavailable';
    end if;
  end if;

  return jsonb_build_object(
    'company_id', job.company_id, 'document_id', job.document_id, 'document_version_id', job.document_version_id,
    'attempt', job.attempt, 'status', job.status, 'finished_at', job.finished_at, 'text_status', p_text_status,
    'page_count', p_page_count, 'proposal_count', p_proposal_count, 'has_pdf', has_pdf
  );
end;
$$;

revoke all on function
  opencharter_private.extraction_envelope_bytes(jsonb),
  public.read_document_extraction_source(uuid, uuid, uuid, integer),
  public.complete_document_extraction_job(uuid, uuid, uuid, integer, text, integer, integer, jsonb, jsonb, jsonb)
from public, anon, authenticated, service_role;
grant execute on function
  public.read_document_extraction_source(uuid, uuid, uuid, integer),
  public.complete_document_extraction_job(uuid, uuid, uuid, integer, text, integer, integer, jsonb, jsonb, jsonb)
to service_role;
