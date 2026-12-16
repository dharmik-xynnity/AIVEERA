-- =============================================================================================
-- AIVEERA · 009 · AI credits in plans, and AI cost tracking
--
-- Plans include a monthly allowance of AI credits. Each AI feature (agent) costs a number of credits per
-- use, so expensive actions (design import) use more than cheap ones (wording). Platform administrators
-- can add extra monthly credits to an organization (top-ups). Model prices turn recorded token usage into
-- cost, for the AI cost dashboard. All values are editable in the admin console.
-- =============================================================================================

-- ---------------------------------------------------------------------------- plans: AI credits + updated pricing
ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS ai_credits_monthly integer NOT NULL DEFAULT 0 CHECK (ai_credits_monthly >= -1);
COMMENT ON COLUMN plans.ai_credits_monthly IS 'AI credits included per calendar month; -1 = unlimited (fair use), 0 = no AI.';

UPDATE plans SET ai_credits_monthly = 20 WHERE id = 'free';
UPDATE plans SET ai_credits_monthly = 300, price_monthly = 59, price_yearly = 590,
  description = 'Branded certificates, bulk issuance, analytics and AI design tools.' WHERE id = 'professional';
UPDATE plans SET ai_credits_monthly = 1000, price_monthly = 229, price_yearly = 2290,
  description = 'High volume, API access, team collaboration and the full AI suite.' WHERE id = 'business';
UPDATE plans SET ai_credits_monthly = -1,
  description = 'Unlimited volume and AI, SSO, dedicated infrastructure.' WHERE id = 'enterprise';

-- ---------------------------------------------------------------------------- organization top-ups
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS ai_extra_credits integer NOT NULL DEFAULT 0 CHECK (ai_extra_credits >= 0);
COMMENT ON COLUMN organizations.ai_extra_credits IS 'Extra AI credits per month on top of the plan, granted by a platform administrator.';

-- ---------------------------------------------------------------------------- credits per AI feature
ALTER TABLE ai_agents
  ADD COLUMN IF NOT EXISTS credit_cost integer NOT NULL DEFAULT 1 CHECK (credit_cost BETWEEN 0 AND 1000);
COMMENT ON COLUMN ai_agents.credit_cost IS 'Credits an organization uses per run. 0 = free for organizations (platform cost).';

UPDATE ai_agents SET credit_cost = CASE key
  WHEN 'studio-designer'        THEN 5   -- includes the template picker step
  WHEN 'studio-template-picker' THEN 0
  WHEN 'studio-design-importer' THEN 10
  WHEN 'design-translator'      THEN 3
  WHEN 'certificate-writer'     THEN 1
  WHEN 'bulk-mapper'            THEN 1
  WHEN 'data-analyst'           THEN 2
  WHEN 'audit-explainer'        THEN 2
  ELSE 0                                 -- administrator tools and public features are platform cost
END;

-- ---------------------------------------------------------------------------- model prices
CREATE TABLE ai_model_prices (
  model             text PRIMARY KEY CHECK (length(model) BETWEEN 1 AND 120),
  input_per_mtok    numeric(10, 4) NOT NULL CHECK (input_per_mtok >= 0),
  output_per_mtok   numeric(10, 4) NOT NULL CHECK (output_per_mtok >= 0),
  updated_at        timestamptz    NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_model_prices IS 'USD per million tokens. A price applies to the model id and to ids that start with it (dated variants).';

-- Anthropic list prices; add or update other providers' models in Admin → AI configuration.
INSERT INTO ai_model_prices (model, input_per_mtok, output_per_mtok) VALUES
  ('claude-opus-5-5',   4.00, 20.00),
  ('claude-sonnet-5-5', 2.00, 10.00),
  ('claude-haiku-5-5',  0.10,  0.50),
  ('claude-fable-5-2',  8.00, 40.00),
  ('claude-opus-5',     5.00, 25.00),
  ('claude-sonnet-5',   2.00, 10.00)
ON CONFLICT (model) DO NOTHING;

-- ---------------------------------------------------------------------------- public AI usage (no organization to bill)
CREATE TABLE ai_public_usage (
  day            date    NOT NULL,
  agent_key      text    NOT NULL REFERENCES ai_agents (key) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  model          text    NOT NULL DEFAULT '',
  requests       integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
  input_tokens   bigint  NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens  bigint  NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  PRIMARY KEY (day, agent_key, model)
);
COMMENT ON TABLE ai_public_usage IS 'Daily totals for public AI features (verification page), which are not tied to an organization.';
