-- Visitors look around the demo organization without signing in, and every other wallet gets an
-- organization of its own with its own contract. Existing records are only marked, never moved.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

-- "new" has no name or contract yet. The contract is deployed while "setting_up".
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS setup_state text NOT NULL DEFAULT 'ready'
  CHECK (setup_state IN ('new', 'setting_up', 'failed', 'ready'));
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS setup_started_at timestamptz;

UPDATE organizations SET is_demo = true
WHERE id = (SELECT organization_id FROM treasury_accounts WHERE status = 'active' ORDER BY created_at LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM organizations WHERE is_demo);

CREATE UNIQUE INDEX IF NOT EXISTS organizations_one_demo ON organizations(is_demo) WHERE is_demo;
