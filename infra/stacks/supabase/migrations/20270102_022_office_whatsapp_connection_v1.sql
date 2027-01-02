BEGIN;

-- Onboarding step 3: durable binding of a WhatsApp connection confirmed by
-- ELUS360. The row only exists as a confirmed binding; pending attempts are
-- not persisted as a binding. Writes go through SECURITY DEFINER functions
-- that enforce tenant scope and owner/admin membership and append Core audit.

ALTER TYPE wandora.audit_action ADD VALUE IF NOT EXISTS 'office-whatsapp-connect-requested';
ALTER TYPE wandora.audit_action ADD VALUE IF NOT EXISTS 'office-whatsapp-connected';
ALTER TYPE wandora.audit_action ADD VALUE IF NOT EXISTS 'office-whatsapp-disconnected';
ALTER TYPE wandora.audit_action ADD VALUE IF NOT EXISTS 'office-whatsapp-revoked';

CREATE TABLE IF NOT EXISTS wandora.office_whatsapp_connections (
  organization_id uuid PRIMARY KEY REFERENCES wandora.organizations(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider = 'elus360'),
  provider_channel_ref text CHECK (
    provider_channel_ref IS NULL
    OR provider_channel_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
  ),
  connected_at timestamptz NOT NULL,
  connected_by_user_id uuid NOT NULL REFERENCES wandora.users(id) ON DELETE RESTRICT,
  revoked_at timestamptz,
  revoked_by_user_id uuid REFERENCES wandora.users(id) ON DELETE RESTRICT,
  revoke_reason text CHECK (
    revoke_reason IS NULL OR revoke_reason IN ('owner', 'provider-disconnected')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL)
    OR (
      revoked_at IS NOT NULL
      AND (
        (revoke_reason = 'owner' AND revoked_by_user_id IS NOT NULL)
        OR (revoke_reason = 'provider-disconnected' AND revoked_by_user_id IS NULL)
      )
    )
  )
);

DROP TRIGGER IF EXISTS office_whatsapp_connections_set_updated_at
  ON wandora.office_whatsapp_connections;
CREATE TRIGGER office_whatsapp_connections_set_updated_at
  BEFORE UPDATE ON wandora.office_whatsapp_connections
  FOR EACH ROW EXECUTE FUNCTION wandora.set_updated_at();

ALTER TABLE wandora.office_whatsapp_connections ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON wandora.office_whatsapp_connections
  FROM PUBLIC, anon, authenticated, service_role, wandora_core_runtime;

GRANT SELECT ON wandora.office_whatsapp_connections TO wandora_core_runtime;

DROP POLICY IF EXISTS office_whatsapp_connections_core_runtime_read
  ON wandora.office_whatsapp_connections;
CREATE POLICY office_whatsapp_connections_core_runtime_read
  ON wandora.office_whatsapp_connections
  FOR SELECT TO wandora_core_runtime
  USING (organization_id = wandora.current_core_organization_id());

CREATE OR REPLACE FUNCTION wandora_private.audit_office_whatsapp_connect_requested_v1(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_risk_version text,
  p_correlation_id text,
  p_occurred_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, wandora, wandora_private, pg_temp
AS $$
DECLARE
  v_risk_version text := lower(btrim(coalesce(p_risk_version, '')));
  v_correlation_id text := btrim(coalesce(p_correlation_id, ''));
  v_occurred_at timestamptz := coalesce(p_occurred_at, now());
BEGIN
  IF p_organization_id IS DISTINCT FROM wandora.current_core_organization_id() THEN
    RAISE EXCEPTION 'office_whatsapp_tenant_mismatch';
  END IF;

  IF p_organization_id IS NULL
     OR p_actor_user_id IS NULL
     OR v_risk_version !~ '^[a-z0-9][a-z0-9-]{1,63}$'
     OR length(v_correlation_id) NOT BETWEEN 8 AND 200
  THEN
    RAISE EXCEPTION 'office_whatsapp_invalid_input' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM wandora.memberships m
      JOIN wandora.organizations o ON o.id = m.organization_id
     WHERE m.organization_id = p_organization_id
       AND m.user_id = p_actor_user_id
       AND m.status = 'active'
       AND m.role IN ('owner', 'admin')
       AND o.status = 'active'
  ) THEN
    RAISE EXCEPTION 'office_whatsapp_mutation_forbidden' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('wandora.organization_id', p_organization_id::text, true);
  PERFORM wandora.append_core_audit(
    p_organization_id,
    'human'::wandora.audit_actor_type,
    p_actor_user_id::text,
    'office-whatsapp-connect-requested'::wandora.audit_action,
    'office-connection',
    p_organization_id::text,
    v_correlation_id,
    v_occurred_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION wandora_private.record_office_whatsapp_connection_v1(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_provider_channel_ref text,
  p_correlation_id text,
  p_occurred_at timestamptz
)
RETURNS TABLE (
  provider_channel_ref text,
  connected_at timestamptz,
  connected_by_user_id uuid,
  inserted boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, wandora, wandora_private, pg_temp
AS $$
DECLARE
  v_channel_ref text := nullif(btrim(coalesce(p_provider_channel_ref, '')), '');
  v_correlation_id text := btrim(coalesce(p_correlation_id, ''));
  v_occurred_at timestamptz := coalesce(p_occurred_at, now());
  v_existing wandora.office_whatsapp_connections%ROWTYPE;
BEGIN
  IF p_organization_id IS DISTINCT FROM wandora.current_core_organization_id() THEN
    RAISE EXCEPTION 'office_whatsapp_tenant_mismatch';
  END IF;

  IF p_organization_id IS NULL
     OR p_actor_user_id IS NULL
     OR length(v_correlation_id) NOT BETWEEN 8 AND 200
     OR (
       v_channel_ref IS NOT NULL
       AND v_channel_ref !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
     )
  THEN
    RAISE EXCEPTION 'office_whatsapp_invalid_input' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM wandora.memberships m
      JOIN wandora.organizations o ON o.id = m.organization_id
     WHERE m.organization_id = p_organization_id
       AND m.user_id = p_actor_user_id
       AND m.status = 'active'
       AND m.role IN ('owner', 'admin')
       AND o.status = 'active'
  ) THEN
    RAISE EXCEPTION 'office_whatsapp_mutation_forbidden' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
    INTO v_existing
    FROM wandora.office_whatsapp_connections c
   WHERE c.organization_id = p_organization_id
   FOR UPDATE;

  IF FOUND AND v_existing.revoked_at IS NULL THEN
    RETURN QUERY
      SELECT v_existing.provider_channel_ref,
             v_existing.connected_at,
             v_existing.connected_by_user_id,
             false;
    RETURN;
  END IF;

  INSERT INTO wandora.office_whatsapp_connections (
    organization_id,
    provider,
    provider_channel_ref,
    connected_at,
    connected_by_user_id,
    revoked_at,
    revoked_by_user_id,
    revoke_reason
  ) VALUES (
    p_organization_id,
    'elus360',
    v_channel_ref,
    v_occurred_at,
    p_actor_user_id,
    NULL,
    NULL,
    NULL
  )
  ON CONFLICT (organization_id) DO UPDATE SET
    provider = 'elus360',
    provider_channel_ref = coalesce(
      EXCLUDED.provider_channel_ref,
      wandora.office_whatsapp_connections.provider_channel_ref
    ),
    connected_at = EXCLUDED.connected_at,
    connected_by_user_id = EXCLUDED.connected_by_user_id,
    revoked_at = NULL,
    revoked_by_user_id = NULL,
    revoke_reason = NULL;

  PERFORM set_config('wandora.organization_id', p_organization_id::text, true);
  PERFORM wandora.append_core_audit(
    p_organization_id,
    'human'::wandora.audit_actor_type,
    p_actor_user_id::text,
    'office-whatsapp-connected'::wandora.audit_action,
    'office-connection',
    p_organization_id::text,
    v_correlation_id,
    v_occurred_at
  );

  RETURN QUERY
    SELECT c.provider_channel_ref,
           c.connected_at,
           c.connected_by_user_id,
           true
      FROM wandora.office_whatsapp_connections c
     WHERE c.organization_id = p_organization_id;
END;
$$;

CREATE OR REPLACE FUNCTION wandora_private.revoke_office_whatsapp_connection_v1(
  p_organization_id uuid,
  p_actor_user_id uuid,
  p_reason text,
  p_correlation_id text,
  p_occurred_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, wandora, wandora_private, pg_temp
AS $$
DECLARE
  v_reason text := lower(btrim(coalesce(p_reason, '')));
  v_correlation_id text := btrim(coalesce(p_correlation_id, ''));
  v_occurred_at timestamptz := coalesce(p_occurred_at, now());
  v_existing wandora.office_whatsapp_connections%ROWTYPE;
BEGIN
  IF p_organization_id IS DISTINCT FROM wandora.current_core_organization_id() THEN
    RAISE EXCEPTION 'office_whatsapp_tenant_mismatch';
  END IF;

  IF p_organization_id IS NULL
     OR p_actor_user_id IS NULL
     OR v_reason NOT IN ('owner', 'provider-disconnected')
     OR length(v_correlation_id) NOT BETWEEN 8 AND 200
  THEN
    RAISE EXCEPTION 'office_whatsapp_invalid_input' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM wandora.memberships m
      JOIN wandora.organizations o ON o.id = m.organization_id
     WHERE m.organization_id = p_organization_id
       AND m.user_id = p_actor_user_id
       AND m.status = 'active'
       AND m.role IN ('owner', 'admin')
       AND o.status = 'active'
  ) THEN
    RAISE EXCEPTION 'office_whatsapp_mutation_forbidden' USING ERRCODE = 'P0001';
  END IF;

  SELECT *
    INTO v_existing
    FROM wandora.office_whatsapp_connections c
   WHERE c.organization_id = p_organization_id
   FOR UPDATE;

  IF NOT FOUND OR v_existing.revoked_at IS NOT NULL THEN
    RETURN false;
  END IF;

  UPDATE wandora.office_whatsapp_connections
     SET revoked_at = v_occurred_at,
         revoked_by_user_id = CASE WHEN v_reason = 'owner' THEN p_actor_user_id ELSE NULL END,
         revoke_reason = v_reason
   WHERE organization_id = p_organization_id;

  PERFORM set_config('wandora.organization_id', p_organization_id::text, true);
  IF v_reason = 'owner' THEN
    PERFORM wandora.append_core_audit(
      p_organization_id,
      'human'::wandora.audit_actor_type,
      p_actor_user_id::text,
      'office-whatsapp-revoked'::wandora.audit_action,
      'office-connection',
      p_organization_id::text,
      v_correlation_id,
      v_occurred_at
    );
  ELSE
    PERFORM wandora.append_core_audit(
      p_organization_id,
      'system'::wandora.audit_actor_type,
      'wandora-core',
      'office-whatsapp-disconnected'::wandora.audit_action,
      'office-connection',
      p_organization_id::text,
      v_correlation_id,
      v_occurred_at
    );
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION wandora_private.audit_office_whatsapp_connect_requested_v1(
  uuid, uuid, text, text, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION wandora_private.audit_office_whatsapp_connect_requested_v1(
  uuid, uuid, text, text, timestamptz
) TO wandora_core_runtime;

REVOKE ALL ON FUNCTION wandora_private.record_office_whatsapp_connection_v1(
  uuid, uuid, text, text, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION wandora_private.record_office_whatsapp_connection_v1(
  uuid, uuid, text, text, timestamptz
) TO wandora_core_runtime;

REVOKE ALL ON FUNCTION wandora_private.revoke_office_whatsapp_connection_v1(
  uuid, uuid, text, text, timestamptz
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION wandora_private.revoke_office_whatsapp_connection_v1(
  uuid, uuid, text, text, timestamptz
) TO wandora_core_runtime;

COMMIT;
