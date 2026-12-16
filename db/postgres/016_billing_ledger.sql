-- =============================================================================================
-- AIVEERA · 016 · Billing ledger, coupons, GST and invoices
--   * billing_transactions  every payment and refund, with its GST invoice number
--   * billing_profiles      the organization's invoice details (legal name, GSTIN, address)
--   * coupons               discount codes created in Admin → Payments, for Stripe and Razorpay
--   * coupon_redemptions    where each code was used
--   * billing_settings      GST, seller details and the automatic rupee rate
--   * billing_accounts      Stripe changes waiting for payment, Razorpay periods bought ahead, reminders sent
-- =============================================================================================

-- ---------------------------------------------------------------------------- settings
-- one row, created when the administrator first saves; no row means GST off and the manual rate
CREATE TABLE billing_settings (
  id              boolean       PRIMARY KEY DEFAULT true CHECK (id),
  gst_enabled     boolean       NOT NULL DEFAULT false,
  gst_rate        numeric(5,2)  NOT NULL DEFAULT 18 CHECK (gst_rate >= 0 AND gst_rate < 100),
  seller_name     text          NOT NULL DEFAULT '',
  seller_gstin    text          NOT NULL DEFAULT '',
  seller_address  text          NOT NULL DEFAULT '',
  seller_state    text          NOT NULL DEFAULT '',                 -- two-digit GST state code, e.g. 24 (Gujarat)
  invoice_prefix  text          NOT NULL DEFAULT 'AIV' CHECK (invoice_prefix ~ '^[A-Z0-9-]{1,10}$'),
  rate_auto       boolean       NOT NULL DEFAULT false,              -- fetch USD to INR once a day
  rate_margin     numeric(5,2)  NOT NULL DEFAULT 0 CHECK (rate_margin >= 0 AND rate_margin <= 20),
  rate_auto_value numeric(10,4) CHECK (rate_auto_value > 0),
  rate_auto_at    timestamptz,
  updated_at      timestamptz   NOT NULL DEFAULT now(),
  updated_by      text
);

-- ---------------------------------------------------------------------------- organization invoice details
CREATE TABLE billing_profiles (
  organization_id text        PRIMARY KEY REFERENCES organizations (id) ON DELETE CASCADE,
  legal_name      text        NOT NULL DEFAULT '',
  gstin           text        NOT NULL DEFAULT '',
  address         text        NOT NULL DEFAULT '',
  state           text        NOT NULL DEFAULT '',                   -- GST state code
  country         text        NOT NULL DEFAULT 'IN',
  email           text        NOT NULL DEFAULT '',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------- coupons
CREATE TABLE coupons (
  id               text          PRIMARY KEY,
  code             text          NOT NULL UNIQUE CHECK (code = upper(code) AND code ~ '^[A-Z0-9_-]{3,32}$'),
  description      text          NOT NULL DEFAULT '',
  kind             text          NOT NULL CHECK (kind IN ('percent', 'amount')),
  percent_off      numeric(5,2)  CHECK (percent_off > 0 AND percent_off <= 100),
  amount_off_usd   numeric(10,2) CHECK (amount_off_usd > 0),
  applies_to       text          NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all', 'plans', 'credits')),
  plan_ids         text[]        NOT NULL DEFAULT '{}',              -- empty: every plan
  cycles           text[]        NOT NULL DEFAULT '{}',              -- empty: monthly and yearly
  duration         text          NOT NULL DEFAULT 'once' CHECK (duration IN ('once', 'repeating', 'forever')),
  duration_months  integer       CHECK (duration_months BETWEEN 1 AND 36),
  starts_at        timestamptz,
  expires_at       timestamptz,
  max_redemptions  integer       CHECK (max_redemptions > 0),
  per_org_limit    integer       NOT NULL DEFAULT 1 CHECK (per_org_limit > 0),
  active           boolean       NOT NULL DEFAULT true,
  created_by       text,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  updated_at       timestamptz   NOT NULL DEFAULT now(),
  CHECK ((kind = 'percent') = (percent_off IS NOT NULL)),
  CHECK ((kind = 'amount') = (amount_off_usd IS NOT NULL)),
  CHECK ((duration = 'repeating') = (duration_months IS NOT NULL))
);

CREATE TABLE coupon_redemptions (
  id              text          PRIMARY KEY,
  coupon_id       text          NOT NULL REFERENCES coupons (id) ON DELETE CASCADE,
  organization_id text          NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  provider        text          NOT NULL,
  payment_ref     text          NOT NULL,                            -- order, checkout session or subscription
  discount_usd    numeric(10,2) NOT NULL DEFAULT 0,
  created_at      timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (coupon_id, payment_ref)
);
CREATE INDEX coupon_redemptions_org_idx ON coupon_redemptions (coupon_id, organization_id);

-- ---------------------------------------------------------------------------- transactions
CREATE SEQUENCE billing_invoice_seq;

CREATE TABLE billing_transactions (
  id               text          PRIMARY KEY,
  organization_id  text          NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
  provider         text          NOT NULL CHECK (provider IN ('stripe', 'razorpay', 'sandbox')),
  provider_ref     text          NOT NULL,                           -- Stripe invoice/session, Razorpay order, refund id
  payment_ref      text,                                             -- Stripe payment intent, Razorpay payment: refunds and disputes find it
  kind             text          NOT NULL CHECK (kind IN ('plan', 'credits', 'refund')),
  description      text          NOT NULL,
  plan_id          text,
  billing_cycle    text,
  credits          integer,
  currency         text          NOT NULL CHECK (currency IN ('USD', 'INR')),
  subtotal         numeric(12,2) NOT NULL,                           -- before discount and tax, in currency
  discount         numeric(12,2) NOT NULL DEFAULT 0,
  tax              numeric(12,2) NOT NULL DEFAULT 0,
  total            numeric(12,2) NOT NULL,
  tax_lines        jsonb         NOT NULL DEFAULT '[]',              -- [{ "name": "CGST 9%", "amount": 9.00 }]
  coupon_code      text,
  status           text          NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded', 'partially_refunded', 'disputed', 'dispute_lost')),
  refunded         numeric(12,2) NOT NULL DEFAULT 0,
  refund_of        text          REFERENCES billing_transactions (id) ON DELETE SET NULL,
  invoice_number   text          UNIQUE,                             -- ours, sequential per financial year
  provider_invoice_url text,                                         -- Stripe's hosted invoice
  buyer            jsonb         NOT NULL DEFAULT '{}',              -- invoice details at the time of payment
  seller           jsonb         NOT NULL DEFAULT '{}',
  created_by       text,
  created_at       timestamptz   NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
CREATE INDEX billing_transactions_org_idx ON billing_transactions (organization_id, created_at DESC);
CREATE INDEX billing_transactions_created_idx ON billing_transactions (created_at DESC);
CREATE INDEX billing_transactions_payment_idx ON billing_transactions (provider, payment_ref);

-- ---------------------------------------------------------------------------- billing accounts
ALTER TABLE billing_accounts
  ADD COLUMN pending_plan_id     text,                               -- Stripe: change waiting for the customer's payment
  ADD COLUMN pending_cycle       text,
  ADD COLUMN pending_invoice_url text,
  ADD COLUMN pending_expires_at  timestamptz,
  ADD COLUMN next_plan_id        text,                               -- Razorpay: period bought to start when the current one ends
  ADD COLUMN next_cycle          text,
  ADD COLUMN next_period_end     timestamptz,
  ADD COLUMN next_period_value   numeric(12,2),
  ADD COLUMN next_order_id       text,
  ADD COLUMN reminder_stage      integer NOT NULL DEFAULT 0;         -- Razorpay renewal emails sent for this period

-- ---------------------------------------------------------------------------- emails
INSERT INTO email_templates (key, name, description, subject, body, variables, updated_at) VALUES (
  'plan_renewal_due',
  'Plan renewal reminder',
  'Sent to organization admins before and when a plan paid in advance (Razorpay) ends.',
  'Your {{plan}} plan ends on {{endDate}}',
  E'Hi {{name}},\n\nThe {{plan}} plan of {{organization}} is paid until {{endDate}} and does not renew by itself. After that date your features stay on until {{graceDate}}; then the organization moves to the free plan.\n\nRenew it to keep your features without a break.\n\n[[Renew plan|{{link}}]]',
  ARRAY['name', 'organization', 'plan', 'endDate', 'graceDate', 'link'],
  now()
) ON CONFLICT (key) DO NOTHING;

INSERT INTO email_templates (key, name, description, subject, body, variables, updated_at) VALUES (
  'payment_receipt',
  'Payment receipt',
  'Sent to the person who paid, with a link to the invoice.',
  'Receipt {{invoiceNumber}} from {{platformName}}',
  E'Hi {{name}},\n\nThank you for your payment of {{amount}} for {{description}}.\n\nInvoice: {{invoiceNumber}}\nDate: {{date}}\n\n[[Download invoice|{{link}}]]',
  ARRAY['name', 'amount', 'description', 'invoiceNumber', 'date', 'link'],
  now()
) ON CONFLICT (key) DO NOTHING;
