-- Terms & Conditions and Privacy Policy, versioned and managed by the platform administrator (Admin → Legal documents).
-- Every published version of the terms that asks for acceptance must be accepted by each organization user: once at
-- registration (checkbox) and again, in a modal at sign-in, whenever a newer version that asks for acceptance is published.
-- Rows are soft deleted (deleted_at), like the rest. Acceptances are append-only evidence and are never deleted.

CREATE TABLE IF NOT EXISTS legal_documents (
  id                   text PRIMARY KEY,
  kind                 text NOT NULL CHECK (kind IN ('terms', 'privacy')),
  version              text NOT NULL CHECK (length(version) BETWEEN 1 AND 40),
  title                text NOT NULL,
  -- light Markdown: # headings, paragraphs, - bullet lists, **bold**
  content              text NOT NULL DEFAULT '',
  -- shown to users in the acceptance modal ("What changed")
  change_summary       text NOT NULL DEFAULT '',
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  -- false for a correction (typo, formatting) that should not ask everyone to accept again
  requires_acceptance  boolean NOT NULL DEFAULT true,
  published_at         timestamptz,
  published_by         text REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  created_by           text REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  CHECK (status = 'draft' OR published_at IS NOT NULL)
);
COMMENT ON TABLE legal_documents IS 'Versioned Terms & Conditions and Privacy Policy. The current version of a kind is its latest published row.';
CREATE UNIQUE INDEX IF NOT EXISTS legal_documents_version_uidx ON legal_documents (kind, lower(version)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS legal_documents_published_idx ON legal_documents (kind, published_at DESC) WHERE deleted_at IS NULL AND status <> 'draft';

CREATE TABLE IF NOT EXISTS legal_acceptances (
  id            text PRIMARY KEY,
  user_id       text NOT NULL REFERENCES users (id) DEFERRABLE INITIALLY DEFERRED,
  document_id   text NOT NULL REFERENCES legal_documents (id) DEFERRABLE INITIALLY DEFERRED,
  source        text NOT NULL CHECK (source IN ('registration', 'prompt', 'invite')),
  ip_address    text,
  user_agent    text,
  accepted_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE legal_acceptances IS 'Who accepted which version of the terms, when, where from. Append-only.';
CREATE UNIQUE INDEX IF NOT EXISTS legal_acceptances_user_doc_uidx ON legal_acceptances (user_id, document_id);
CREATE INDEX IF NOT EXISTS legal_acceptances_doc_idx ON legal_acceptances (document_id, accepted_at DESC);

-- Starter drafts for the administrator to complete and publish. Nothing is shown to users until a version is published.
INSERT INTO legal_documents (id, kind, version, title, content, change_summary, status)
VALUES
  ('legal_terms_starter', 'terms', '1.0', 'Terms & Conditions',
   E'# Terms & Conditions\n\nThese Terms & Conditions ("Terms") govern your use of AIVEERA (the "Service"), operated by [Company legal name] ("we", "us"). By creating an account or using the Service you agree to these Terms.\n\n## 1. Accounts\n\n- You must provide accurate information and keep your sign-in details secure.\n- You are responsible for all activity under your account and your organization''s workspace.\n\n## 2. Issuing certificates\n\n- You may issue certificates only for achievements you are entitled to certify.\n- You are responsible for the accuracy of certificate data and for having a lawful basis to process recipients'' personal data.\n\n## 3. Acceptable use\n\n- Do not use the Service to issue fraudulent or misleading credentials.\n- Do not attempt to disrupt, reverse engineer or gain unauthorized access to the Service.\n\n## 4. Plans and payment\n\nPaid plans are billed in advance as shown on the pricing page. [Refund and cancellation terms.]\n\n## 5. Termination\n\nWe may suspend accounts that breach these Terms. Issued certificates remain verifiable unless revoked.\n\n## 6. Liability\n\n[Limitation of liability.]\n\n## 7. Changes\n\nWe may update these Terms. When we do, you will be asked to accept the new version before continuing to use the Service.\n\n## 8. Contact\n\n[Contact address and email.]',
   'First version.', 'draft'),
  ('legal_privacy_starter', 'privacy', '1.0', 'Privacy Policy',
   E'# Privacy Policy\n\nThis policy explains how [Company legal name] collects and uses personal data when you use AIVEERA.\n\n## Data we collect\n\n- Account data: name, email, organization details.\n- Certificate data provided by issuing organizations about recipients.\n- Verification logs: time, method, approximate region and device type.\n\n## How we use it\n\n- To provide, secure and improve the Service.\n- To send service emails such as verification links and receipts.\n\n## Sharing\n\nWe do not sell personal data. [Sub-processors, e.g. hosting, email and payment providers.]\n\n## Retention\n\n[Retention periods.]\n\n## Your rights\n\n[Access, correction, deletion and how to contact us.]',
   'First version.', 'draft')
ON CONFLICT (id) DO NOTHING;
