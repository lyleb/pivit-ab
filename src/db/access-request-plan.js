// Migration 032. Chosen pricing option on a public access request.
// Nullable, so existing rows stay unset. Stays out of schema.sql: version
// 000 is already recorded and does not run again.

async function applyAccessRequestPlan(client) {
  await client.query(`
    ALTER TABLE access_requests
      ADD COLUMN IF NOT EXISTS plan TEXT
  `);
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'access_requests_plan_check'
      ) THEN
        ALTER TABLE access_requests
          ADD CONSTRAINT access_requests_plan_check
          CHECK (plan IS NULL OR plan IN ('diy', 'serviced', 'pack5', 'bespoke', 'unsure'));
      END IF;
    END $$
  `);
}

module.exports = { applyAccessRequestPlan };
