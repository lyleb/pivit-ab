// Migration 028. A collaborator can be granted Edit or View on one site.
// memberships.role may be owner, member or collaborator. Existing rows are
// left as they are: nothing is backfilled and nobody is inserted.
// site_grants is one person's Edit or View on one site. A removed grant stays
// in the table, so only an active (site, user) pair has to be unique.
// site_invites mirrors an agency invite: hashed token, email, expiry, revoke,
// used, code hash and attempts. The sites and their roles are child rows,
// because one invite can name more than one site.
// access_requests gains a status and a link to that invite. Both stay empty
// on a request that is already stored, and the landing-page insert does not
// set them.
// Deleting a site removes its grants and the invite rows for that site, so
// site removal keeps working. schema.sql is left alone: version 000 is already
// recorded and does not run again. Re-running this is safe.

async function applySiteAccess(client) {
  await client.query(`
    DO $$
    DECLARE
      old_name text;
    BEGIN
      FOR old_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'memberships'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%role%'
          AND pg_get_constraintdef(oid) NOT LIKE '%collaborator%'
      LOOP
        EXECUTE format('ALTER TABLE memberships DROP CONSTRAINT %I', old_name);
      END LOOP;
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'memberships'::regclass
          AND conname = 'memberships_role_check'
      ) THEN
        ALTER TABLE memberships
          ADD CONSTRAINT memberships_role_check
          CHECK (role IN ('owner', 'member', 'collaborator'));
      END IF;
    END $$
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS site_grants (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      account_id UUID NOT NULL REFERENCES accounts(id),
      site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
      created_by UUID REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      removed_at TIMESTAMPTZ
    )
  `);
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS site_grants_active_site_user
      ON site_grants (site_id, user_id)
      WHERE removed_at IS NULL
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS site_grants_account_user
      ON site_grants (account_id, user_id)
      WHERE removed_at IS NULL
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS site_invites (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      account_id UUID NOT NULL REFERENCES accounts(id),
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_by UUID REFERENCES users(id),
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      used_at TIMESTAMPTZ,
      used_by UUID REFERENCES users(id),
      last_sent_at TIMESTAMPTZ,
      code_hash TEXT,
      code_attempts INTEGER NOT NULL DEFAULT 0,
      code_expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_site_invites_account
      ON site_invites (account_id, created_at DESC)
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_site_invites_email
      ON site_invites (email)
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS site_invite_sites (
      site_invite_id UUID NOT NULL REFERENCES site_invites(id) ON DELETE CASCADE,
      site_id UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
      PRIMARY KEY (site_invite_id, site_id)
    )
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_site_invite_sites_site
      ON site_invite_sites (site_id)
  `);

  await client.query(`
    ALTER TABLE access_requests
      ADD COLUMN IF NOT EXISTS status TEXT
  `);
  await client.query(`
    ALTER TABLE access_requests
      ADD COLUMN IF NOT EXISTS site_invite_id UUID REFERENCES site_invites(id) ON DELETE SET NULL
  `);
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'access_requests_status_check'
      ) THEN
        ALTER TABLE access_requests
          ADD CONSTRAINT access_requests_status_check
          CHECK (status IS NULL OR status IN ('pending', 'approved', 'declined'));
      END IF;
    END $$
  `);
  await client.query(`
    CREATE INDEX IF NOT EXISTS idx_access_requests_site_invite
      ON access_requests (site_invite_id)
      WHERE site_invite_id IS NOT NULL
  `);
}

module.exports = { applySiteAccess };
