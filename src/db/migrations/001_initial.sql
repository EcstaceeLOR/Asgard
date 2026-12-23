CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE stellar_network AS ENUM ('testnet', 'public');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE treasury_status AS ENUM ('active', 'paused');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE allocation_status AS ENUM ('active', 'paused', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('requester', 'approver', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_request_status AS ENUM (
    'draft', 'pending_policy', 'pending_approval', 'approved', 'rejected',
    'reserved', 'settling', 'settled', 'cancelled', 'expired', 'failed'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE reservation_status AS ENUM ('reserved', 'released', 'consumed', 'expired', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE approval_decision AS ENUM ('approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE settlement_status AS ENUM ('pending', 'submitted', 'confirmed', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE audit_source AS ENUM ('api', 'soroban', 'stellar', 'system');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email text NOT NULL,
  display_name text NOT NULL,
  role user_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, email)
);

CREATE TABLE IF NOT EXISTS treasury_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  stellar_public_key text,
  network stellar_network NOT NULL,
  soroban_contract_id text,
  status treasury_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name),
  CHECK (stellar_public_key IS NULL OR stellar_public_key ~ '^G[A-Z2-7]{55}$'),
  CHECK (soroban_contract_id IS NULL OR soroban_contract_id ~ '^C[A-Z2-7]{55}$')
);

CREATE TABLE IF NOT EXISTS assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  treasury_id uuid NOT NULL REFERENCES treasury_accounts(id) ON DELETE CASCADE,
  code text NOT NULL,
  issuer text,
  decimals smallint NOT NULL,
  is_stablecoin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (treasury_id, code, issuer),
  CHECK (code = upper(code) AND char_length(code) BETWEEN 1 AND 12),
  CHECK (decimals BETWEEN 0 AND 7),
  CHECK (issuer IS NULL OR issuer ~ '^G[A-Z2-7]{55}$')
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  treasury_id uuid NOT NULL REFERENCES treasury_accounts(id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (treasury_id, key)
);

CREATE TABLE IF NOT EXISTS recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  treasury_id uuid NOT NULL REFERENCES treasury_accounts(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  stellar_address text NOT NULL,
  approved boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (treasury_id, stellar_address),
  CHECK (stellar_address ~ '^G[A-Z2-7]{55}$')
);

CREATE TABLE IF NOT EXISTS allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  treasury_id uuid NOT NULL REFERENCES treasury_accounts(id) ON DELETE CASCADE,
  allocation_key text NOT NULL,
  name text NOT NULL,
  description text,
  limit_amount numeric(78, 0) NOT NULL,
  protected_reserve_floor numeric(78, 0) NOT NULL DEFAULT 0,
  reserved_amount numeric(78, 0) NOT NULL DEFAULT 0,
  spent_amount numeric(78, 0) NOT NULL DEFAULT 0,
  status allocation_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (treasury_id, allocation_key),
  CHECK (limit_amount >= 0),
  CHECK (protected_reserve_floor >= 0),
  CHECK (reserved_amount >= 0),
  CHECK (spent_amount >= 0),
  CHECK (reserved_amount + spent_amount <= limit_amount),
  CHECK (reserved_amount + spent_amount + protected_reserve_floor <= limit_amount)
);

CREATE TABLE IF NOT EXISTS allocation_categories (
  allocation_id uuid NOT NULL REFERENCES allocations(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES expense_categories(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (allocation_id, category_id)
);

CREATE TABLE IF NOT EXISTS allocation_recipients (
  allocation_id uuid NOT NULL REFERENCES allocations(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES recipients(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (allocation_id, recipient_id)
);

CREATE TABLE IF NOT EXISTS policy_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id uuid NOT NULL REFERENCES allocations(id) ON DELETE CASCADE,
  version integer NOT NULL,
  max_single_payment_amount numeric(78, 0) NOT NULL,
  requires_approval boolean NOT NULL DEFAULT true,
  enforce_reserve_floor boolean NOT NULL DEFAULT true,
  effective_from timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (allocation_id, version),
  CHECK (version > 0),
  CHECK (max_single_payment_amount >= 0)
);

CREATE TABLE IF NOT EXISTS payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key text NOT NULL UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  treasury_id uuid NOT NULL REFERENCES treasury_accounts(id) ON DELETE RESTRICT,
  allocation_id uuid REFERENCES allocations(id) ON DELETE RESTRICT,
  recipient_id uuid NOT NULL REFERENCES recipients(id) ON DELETE RESTRICT,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount numeric(78, 0) NOT NULL,
  purpose text NOT NULL,
  category_key text NOT NULL,
  status payment_request_status NOT NULL DEFAULT 'draft',
  policy_version integer,
  policy_result jsonb,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (amount > 0),
  CHECK (length(trim(purpose)) > 0),
  CHECK (length(trim(category_key)) > 0)
);

CREATE INDEX IF NOT EXISTS payment_requests_treasury_status_idx ON payment_requests(treasury_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_requests_allocation_idx ON payment_requests(allocation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_request_id uuid NOT NULL UNIQUE REFERENCES payment_requests(id) ON DELETE RESTRICT,
  allocation_id uuid NOT NULL REFERENCES allocations(id) ON DELETE RESTRICT,
  amount numeric(78, 0) NOT NULL,
  status reservation_status NOT NULL DEFAULT 'reserved',
  soroban_reservation_id text UNIQUE,
  reserved_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  released_at timestamptz,
  release_reason text,
  CHECK (amount > 0),
  CHECK ((status IN ('released', 'expired', 'failed') AND released_at IS NOT NULL) OR status IN ('reserved', 'consumed'))
);

CREATE INDEX IF NOT EXISTS reservations_allocation_status_idx ON reservations(allocation_id, status, reserved_at DESC);

CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_request_id uuid NOT NULL REFERENCES payment_requests(id) ON DELETE RESTRICT,
  approver_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision approval_decision NOT NULL,
  reason text,
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_request_id, approver_id)
);

CREATE TABLE IF NOT EXISTS settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_request_id uuid NOT NULL UNIQUE REFERENCES payment_requests(id) ON DELETE RESTRICT,
  status settlement_status NOT NULL DEFAULT 'pending',
  stellar_transaction_hash text UNIQUE,
  stellar_ledger bigint,
  settled_amount numeric(78, 0),
  failure_code text,
  failure_message text,
  submitted_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (settled_amount IS NULL OR settled_amount > 0),
  CHECK (status <> 'confirmed' OR stellar_transaction_hash IS NOT NULL),
  CHECK (status <> 'failed' OR failure_code IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid,
  event_type text NOT NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  request_id text,
  source audit_source NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_org_time_idx ON audit_events(organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events(entity_type, entity_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS soroban_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  treasury_id uuid NOT NULL REFERENCES treasury_accounts(id) ON DELETE CASCADE,
  contract_id text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  transaction_hash text NOT NULL,
  ledger bigint NOT NULL,
  payload jsonb NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contract_id, event_id),
  UNIQUE (transaction_hash, event_type, ledger)
);

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS organizations_set_updated_at ON organizations;
CREATE TRIGGER organizations_set_updated_at BEFORE UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS treasury_accounts_set_updated_at ON treasury_accounts;
CREATE TRIGGER treasury_accounts_set_updated_at BEFORE UPDATE ON treasury_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS recipients_set_updated_at ON recipients;
CREATE TRIGGER recipients_set_updated_at BEFORE UPDATE ON recipients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS allocations_set_updated_at ON allocations;
CREATE TRIGGER allocations_set_updated_at BEFORE UPDATE ON allocations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS payment_requests_set_updated_at ON payment_requests;
CREATE TRIGGER payment_requests_set_updated_at BEFORE UPDATE ON payment_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS settlements_set_updated_at ON settlements;
CREATE TRIGGER settlements_set_updated_at BEFORE UPDATE ON settlements FOR EACH ROW EXECUTE FUNCTION set_updated_at();
