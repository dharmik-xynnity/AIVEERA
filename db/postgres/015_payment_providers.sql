-- =============================================================================================
-- AIVEERA · 015 · Payment providers chosen by the platform administrator
--   * payment_settings   the provider new payments use (Admin → Payments)
--   * payment_providers  keys and currency of each provider; secrets are encrypted
--   * billing_accounts   which provider a plan was paid through, and prepaid (Razorpay) periods
-- =============================================================================================

CREATE TABLE payment_settings (
  id              boolean     PRIMARY KEY DEFAULT true CHECK (id),
  active_provider text        NOT NULL CHECK (active_provider IN ('stripe', 'razorpay', 'none')),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text
);
COMMENT ON TABLE payment_settings IS 'No row: never chosen, so STRIPE_SECRET_KEY (if set) decides.';

CREATE TABLE payment_providers (
  provider       text          PRIMARY KEY CHECK (provider IN ('stripe', 'razorpay')),
  key_id         text,                               -- Razorpay key id (public)
  secret         text          NOT NULL,             -- AES-256-GCM, see src/lib/ai/secret-box.ts
  secret_hint    text          NOT NULL,
  webhook_secret text,                               -- AES-256-GCM
  live           boolean       NOT NULL,
  currency       text          NOT NULL CHECK (currency IN ('USD', 'INR')),
  inr_per_usd    numeric(10,4) CHECK (inr_per_usd > 0),
  updated_at     timestamptz   NOT NULL DEFAULT now(),
  CHECK (provider <> 'razorpay' OR key_id IS NOT NULL),
  CHECK (currency <> 'INR' OR inr_per_usd IS NOT NULL)
);

ALTER TABLE billing_accounts
  ADD COLUMN provider     text NOT NULL DEFAULT 'stripe' CHECK (provider IN ('stripe', 'razorpay')),
  ADD COLUMN period_start timestamptz,               -- prepaid periods only
  ADD COLUMN period_value numeric(12,2);             -- USD value of the prepaid period, for upgrades
