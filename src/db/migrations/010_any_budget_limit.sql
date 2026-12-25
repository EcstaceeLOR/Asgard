-- A limit with no allocation covers whichever budget Asgard chooses.
ALTER TABLE agent_mandates DROP CONSTRAINT IF EXISTS agent_mandates_pkey;
ALTER TABLE agent_mandates ALTER COLUMN allocation_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agent_mandates_one_per_budget
  ON agent_mandates ((COALESCE(allocation_id, '00000000-0000-0000-0000-000000000000'::uuid)));
