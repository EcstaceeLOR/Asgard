-- Each organization has exactly one admin: its financial manager.
CREATE UNIQUE INDEX IF NOT EXISTS users_one_admin_per_organization
  ON users(organization_id)
  WHERE role = 'admin';
