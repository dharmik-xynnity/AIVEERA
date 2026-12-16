-- Hide a plan from customers without deactivating it (Admin → Plans → "Hide from customers").
-- Meant for the system plans, which cannot be deactivated: e.g. Enterprise can be taken off the pricing page and
-- Plan & billing while sales still assign it and contracts keep working. Only what customers see changes:
-- administrators still assign the plan and organizations already on it still see it.
ALTER TABLE plans ADD COLUMN IF NOT EXISTS listed boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN plans.listed IS 'false: not shown on the pricing page or in Plan & billing (organizations on the plan still see it).';
