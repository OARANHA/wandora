BEGIN;

-- Private, test-mode provisioning journal for the ELUS360 checkout -> Core
-- onboarding -> Ana -> Paperclip binding journey. It records only identifiers
-- and status, never profile content, e-mail, secrets or tokens.

CREATE TABLE IF NOT EXISTS wandora_private.elus360_provisioning_requests (
  request_key text PRIMARY KEY CHECK (request_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  paperclip_company_ref text NOT NULL CHECK (
    paperclip_company_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  organization_id uuid NOT NULL REFERENCES wandora.organizations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES wandora.users(id) ON DELETE RESTRICT,
  employee_id uuid REFERENCES wandora.digital_employees(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('core_ready', 'completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id),
  UNIQUE (paperclip_company_ref)
);

DROP TRIGGER IF EXISTS elus360_provisioning_requests_set_updated_at
  ON wandora_private.elus360_provisioning_requests;
CREATE TRIGGER elus360_provisioning_requests_set_updated_at
  BEFORE UPDATE ON wandora_private.elus360_provisioning_requests
  FOR EACH ROW EXECUTE FUNCTION wandora.set_updated_at();

ALTER TABLE wandora_private.elus360_provisioning_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON wandora_private.elus360_provisioning_requests
  FROM PUBLIC, anon, authenticated, service_role, wandora_core_runtime;

CREATE OR REPLACE FUNCTION wandora_private.prepare_elus360_provisioning_v1(
  p_request_key text,
  p_fingerprint text,
  p_organization_id uuid,
  p_user_id uuid,
  p_paperclip_company_ref text
)
RETURNS TABLE (
  request_key text,
  organization_id uuid,
  user_id uuid,
  employee_id uuid,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, wandora, wandora_private, pg_temp
AS $$
DECLARE
  v_request_key text := btrim(coalesce(p_request_key, ''));
  v_fingerprint text := lower(btrim(coalesce(p_fingerprint, '')));
  v_company_ref text := lower(btrim(coalesce(p_paperclip_company_ref, '')));
  v_existing wandora_private.elus360_provisioning_requests%ROWTYPE;
  v_mapping wandora_private.control_plane_provider_bindings%ROWTYPE;
BEGIN
  IF v_request_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$'
     OR v_fingerprint !~ '^[0-9a-f]{64}$'
     OR v_company_ref !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p_organization_id IS NULL
     OR p_user_id IS NULL
  THEN
    RAISE EXCEPTION 'elus360_provisioning_invalid_input' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM wandora.organizations o
      JOIN wandora.memberships m
        ON m.organization_id = o.id
     WHERE o.id = p_organization_id
       AND o.status = 'active'
       AND m.user_id = p_user_id
       AND m.status = 'active'
       AND m.role IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'elus360_provisioning_membership_invalid' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('elus360-provisioning-company:' || v_company_ref, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('elus360-provisioning:' || v_request_key, 0));

  SELECT *
    INTO v_existing
    FROM wandora_private.elus360_provisioning_requests r
   WHERE r.request_key = v_request_key
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.request_fingerprint <> v_fingerprint
       OR v_existing.organization_id <> p_organization_id
       OR v_existing.user_id <> p_user_id
       OR v_existing.paperclip_company_ref <> v_company_ref
    THEN
      RAISE EXCEPTION 'elus360_provisioning_idempotency_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY
      SELECT r.request_key, r.organization_id, r.user_id, r.employee_id, r.status
        FROM wandora_private.elus360_provisioning_requests r
       WHERE r.request_key = v_request_key;
    RETURN;
  END IF;

  SELECT *
    INTO v_mapping
    FROM wandora_private.control_plane_provider_bindings b
   WHERE b.provider = 'paperclip'
     AND b.organization_id = p_organization_id
   FOR UPDATE;

  IF FOUND AND v_mapping.provider_company_ref <> v_company_ref THEN
    RAISE EXCEPTION 'elus360_provisioning_binding_conflict' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
    INTO v_mapping
    FROM wandora_private.control_plane_provider_bindings b
   WHERE b.provider = 'paperclip'
     AND b.provider_company_ref = v_company_ref
   FOR UPDATE;

  IF FOUND AND v_mapping.organization_id <> p_organization_id THEN
    RAISE EXCEPTION 'elus360_provisioning_binding_conflict' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM wandora_private.control_plane_provider_bindings b
     WHERE b.provider = 'paperclip'
       AND b.organization_id = p_organization_id
       AND b.provider_company_ref = v_company_ref
  ) THEN
    INSERT INTO wandora_private.control_plane_provider_bindings (
      organization_id, provider, provider_company_ref
    ) VALUES (p_organization_id, 'paperclip', v_company_ref);
  END IF;

  INSERT INTO wandora_private.digital_employee_catalog_hire_eligibility (
    organization_id, catalog_key, enabled
  ) VALUES (p_organization_id, 'ana-commercial-v1', true)
  ON CONFLICT ON CONSTRAINT digital_employee_catalog_hire_eligibility_pkey
  DO UPDATE SET enabled = true;

  INSERT INTO wandora_private.elus360_provisioning_requests (
    request_key, request_fingerprint, paperclip_company_ref,
    organization_id, user_id, employee_id, status
  ) VALUES (
    v_request_key, v_fingerprint, v_company_ref,
    p_organization_id, p_user_id, NULL, 'core_ready'
  )
  RETURNING * INTO v_existing;

  RETURN QUERY SELECT v_existing.request_key, v_existing.organization_id, v_existing.user_id, v_existing.employee_id, v_existing.status;
END;
$$;

CREATE OR REPLACE FUNCTION wandora_private.finalize_elus360_provisioning_v1(
  p_request_key text,
  p_employee_id uuid
)
RETURNS TABLE (
  request_key text,
  organization_id uuid,
  user_id uuid,
  employee_id uuid,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, wandora, wandora_private, pg_temp
AS $$
DECLARE
  v_request_key text := btrim(coalesce(p_request_key, ''));
  v_request wandora_private.elus360_provisioning_requests%ROWTYPE;
BEGIN
  IF v_request_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$' OR p_employee_id IS NULL THEN
    RAISE EXCEPTION 'elus360_provisioning_invalid_input' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
    INTO v_request
    FROM wandora_private.elus360_provisioning_requests r
   WHERE r.request_key = v_request_key
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'elus360_provisioning_request_missing' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM wandora.digital_employees de
     WHERE de.organization_id = v_request.organization_id
       AND de.id = p_employee_id
       AND de.display_name = 'Ana'
       AND de.role = 'commercial-assistant'
       AND de.autonomy_mode = 'supervised'
       AND de.status = 'active'
  ) THEN
    RAISE EXCEPTION 'elus360_provisioning_employee_invalid' USING ERRCODE = 'P0001';
  END IF;

  UPDATE wandora_private.elus360_provisioning_requests r
     SET employee_id = p_employee_id,
         status = 'completed'
   WHERE r.request_key = v_request_key;

  RETURN QUERY
    SELECT r.request_key, r.organization_id, r.user_id, r.employee_id, r.status
      FROM wandora_private.elus360_provisioning_requests r
     WHERE r.request_key = v_request_key;
END;
$$;

REVOKE ALL ON FUNCTION wandora_private.prepare_elus360_provisioning_v1(
  text, text, uuid, uuid, text
) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION wandora_private.finalize_elus360_provisioning_v1(
  text, uuid
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION wandora_private.prepare_elus360_provisioning_v1(
  text, text, uuid, uuid, text
) TO wandora_core_runtime;
GRANT EXECUTE ON FUNCTION wandora_private.finalize_elus360_provisioning_v1(
  text, uuid
) TO wandora_core_runtime;

COMMENT ON TABLE wandora_private.elus360_provisioning_requests IS
  'Test-mode idempotency journal for ELUS360 post-checkout provisioning: identifiers and status only, no profile/email/secrets.';
COMMENT ON FUNCTION wandora_private.prepare_elus360_provisioning_v1(text,text,uuid,uuid,text) IS
  'Core-runtime test provisioning step: records the request, enforces one Paperclip company per organization, enables only the Ana catalog hire and returns the existing state on replay.';
COMMENT ON FUNCTION wandora_private.finalize_elus360_provisioning_v1(text,uuid) IS
  'Marks a test provisioning request completed after the canonical Core Ana projection is active. No provider credentials or PII are accepted.';

COMMIT;
