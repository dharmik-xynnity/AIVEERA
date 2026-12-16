-- Plan lifecycle (Admin → Plans): platform administrators add plans, deactivate them and remove them.
--  * status 'active'   — offered on the pricing page and in Plan & billing.
--  * status 'inactive' — no longer offered to new customers; can be offered again.
--  * status 'retired'  — removed by the administrator while organizations are still on it.
-- Organizations already on an inactive or retired plan keep it, its limits and features, and can renew it; only
-- organizations not on the plan are prevented from choosing it. A plan nobody uses is soft deleted instead (deleted_at).
-- 'free' and 'enterprise' are system plans (new registrations, plan-period fallback, sales contracts) and stay active.

-- plan ids were limited to the four built-in plans; new plans get an id derived from their name
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_id_check;
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_id_format_chk;
ALTER TABLE plans ADD CONSTRAINT plans_id_format_chk CHECK (id ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$');

ALTER TABLE plans ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_status_chk;
ALTER TABLE plans ADD CONSTRAINT plans_status_chk CHECK (status IN ('active', 'inactive', 'retired'));
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_system_active_chk;
ALTER TABLE plans ADD CONSTRAINT plans_system_active_chk CHECK (id NOT IN ('free', 'enterprise') OR status = 'active');

-- order on the pricing page; also places a new plan among the built-in tiers for template-library access
ALTER TABLE plans ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;
UPDATE plans SET sort_order = CASE id WHEN 'free' THEN 0 WHEN 'professional' THEN 100 WHEN 'business' THEN 200 WHEN 'enterprise' THEN 300 ELSE sort_order END
 WHERE sort_order = 0 AND id IN ('professional', 'business', 'enterprise');

ALTER TABLE plans ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE plans ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN plans.status IS 'active: offered to new customers; inactive: hidden from new customers; retired: removed, kept for organizations still on it.';
COMMENT ON COLUMN plans.sort_order IS 'Order on the pricing page; a plan ranks with the highest built-in plan at or before it for template access.';
