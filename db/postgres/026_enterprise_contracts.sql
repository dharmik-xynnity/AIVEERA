-- Enterprise contracts, custom per-organization limits, and manual billing transactions (AV-49).
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS custom_certificate_limit integer,
  ADD COLUMN IF NOT EXISTS custom_staff_limit integer,
  ADD COLUMN IF NOT EXISTS custom_ai_credits_monthly integer;

CREATE TABLE IF NOT EXISTS enterprise_contracts (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  agreed_price_usd numeric(10,2) NOT NULL DEFAULT 0,
  billing_cycle text NOT NULL DEFAULT 'yearly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  end_action text NOT NULL DEFAULT 'renewal' CHECK (end_action IN ('renewal', 'downgrade')),
  fallback_plan_id text NOT NULL DEFAULT 'free' REFERENCES plans(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'renewal_due', 'ended')),
  notes text NOT NULL DEFAULT '',
  reminded_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS enterprise_contracts_org_idx
  ON enterprise_contracts (organization_id, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE billing_transactions DROP CONSTRAINT IF EXISTS billing_transactions_provider_check;
ALTER TABLE billing_transactions ADD CONSTRAINT billing_transactions_provider_check
  CHECK (provider IN ('stripe', 'razorpay', 'sandbox', 'manual'));

INSERT INTO email_templates (key, name, description, subject, body, variables)
VALUES
  (
    'enterprise_contract_reminder',
    'Enterprise contract renewal reminder',
    'Sent before an Enterprise contract ends.',
    'Enterprise contract for {{organizationName}} ends on {{endDate}}',
    'Hi {{name}},

The Enterprise contract for {{organizationName}} is scheduled to end on {{endDate}}.

Agreed plan action at term end: {{endAction}}.

[[Review billing|{{billingUrl}}]]',
    ARRAY['platformName', 'name', 'organizationName', 'endDate', 'endAction', 'billingUrl']
  ),
  (
    'enterprise_contract_ended',
    'Enterprise contract ended',
    'Sent when an Enterprise contract reaches its end date.',
    'Enterprise contract for {{organizationName}} has ended',
    'Hi {{name}},

The Enterprise contract for {{organizationName}} ended on {{endDate}}.

{{outcomeMessage}}

[[Review billing|{{billingUrl}}]]',
    ARRAY['platformName', 'name', 'organizationName', 'endDate', 'outcomeMessage', 'billingUrl']
  )
ON CONFLICT (key) DO NOTHING;
