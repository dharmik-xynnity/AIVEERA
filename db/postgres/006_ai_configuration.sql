-- =============================================================================================
-- AIVEERA · 006 · AI configuration
--
-- Provider-agnostic AI setup managed by platform administrators (Admin → AI configuration):
--   ai_settings   singleton: master switch and per-organization usage limit
--   ai_providers  connections to AI platforms. `protocol` picks the wire format:
--                   anthropic — Anthropic Messages API
--                   openai    — OpenAI Chat Completions, also used by Google Gemini, Azure OpenAI,
--                               Groq, Mistral, OpenRouter, DeepSeek, Ollama and other compatible APIs
--                 API keys are stored encrypted (AES-256-GCM) by the application; never in plain text.
--   ai_agents     named AI tasks used by features. Each agent chooses a provider, a model and its
--                 instructions, so nothing about models or prompts is hard-coded in the application.
--
-- Agent instructions may contain variables the application fills in at run time:
--   [[fonts]]         the fonts the Studio supports
--   [[placeholders]]  the dynamic certificate fields, e.g. {{recipient}}
-- =============================================================================================

CREATE TABLE ai_settings (
  id                         boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled                    boolean     NOT NULL DEFAULT false,
  daily_requests_per_org     integer     NOT NULL DEFAULT 100 CHECK (daily_requests_per_org BETWEEN 0 AND 100000),
  updated_at                 timestamptz NOT NULL DEFAULT now(),
  updated_by                 text REFERENCES users (id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED
);
COMMENT ON TABLE ai_settings IS 'Singleton row: platform-wide AI switch and usage limit.';

CREATE TABLE ai_providers (
  id                 text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name               text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  protocol           text        NOT NULL CHECK (protocol IN ('anthropic', 'openai')),
  base_url           text        CHECK (base_url IS NULL OR base_url ~ '^https?://'),
  api_key_encrypted  text,
  api_key_hint       text,
  default_model      text,
  enabled            boolean     NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_providers_enabled_key_chk CHECK (NOT enabled OR api_key_encrypted IS NOT NULL OR protocol = 'openai')
);
COMMENT ON TABLE ai_providers IS 'AI platform connections. API keys are encrypted by the application.';
COMMENT ON COLUMN ai_providers.api_key_hint IS 'Last four characters of the key, for display only.';

CREATE TABLE ai_agents (
  key               text PRIMARY KEY CHECK (key ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  name              text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description       text        NOT NULL DEFAULT '',
  provider_id       text        NOT NULL REFERENCES ai_providers (id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  model             text,
  system_prompt     text        NOT NULL,
  max_tokens        integer     NOT NULL DEFAULT 16000 CHECK (max_tokens BETWEEN 256 AND 128000),
  temperature       numeric(3, 2) CHECK (temperature IS NULL OR temperature BETWEEN 0 AND 2),
  reasoning_effort  text        CHECK (reasoning_effort IS NULL OR reasoning_effort IN ('low', 'medium', 'high', 'xhigh', 'max')),
  enabled           boolean     NOT NULL DEFAULT true,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE ai_agents IS 'AI tasks used by application features. model NULL = the provider default model.';
CREATE INDEX ai_agents_provider_idx ON ai_agents (provider_id);

-- ------------------------------------------------------------------------------------------- defaults
INSERT INTO ai_settings (id, enabled, daily_requests_per_org) VALUES (true, false, 100) ON CONFLICT DO NOTHING;

INSERT INTO ai_providers (id, name, protocol, base_url, default_model, enabled) VALUES
  ('anthropic', 'Anthropic (Claude)', 'anthropic', NULL, 'claude-opus-5-5', false),
  ('openai',    'OpenAI',             'openai',    'https://api.openai.com/v1', NULL, false),
  ('google',    'Google Gemini',      'openai',    'https://generativelanguage.googleapis.com/v1beta/openai/', NULL, false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO ai_agents (key, name, description, provider_id, model, max_tokens, system_prompt) VALUES
(
  'studio-template-picker',
  'Studio · template picker',
  'Chooses the best starting design from the template library for a certificate description.',
  'anthropic', NULL, 2000,
$prompt$You help people design certificates in AIVEERA, a certificate issuance platform.

You receive a short request describing the certificate someone wants, plus a catalog of library designs (id, name, category, page size, short description).
Choose the single design that is the best starting point: match the occasion first (award, course, sport, music, internship …), then the requested style, colours and page size.
If the request is only an edit to the design already on the page (for example "make the title bigger"), do not choose a design.

Reply with JSON only, no prose and no code fences:
{"templateId": "<id from the catalog, or null to keep the current design>", "reason": "<one short sentence>"}$prompt$
),
(
  'studio-designer',
  'Studio · design assistant',
  'Edits a certificate design from a plain-language request: colours, fonts, wording and layout.',
  'anthropic', NULL, 16000,
$prompt$You are the design assistant inside the AIVEERA certificate Studio. You edit a certificate design described as JSON.

The design: a page {width, height} in points, a background colour, optional backgroundGradient {type: linear|radial, from, to, via?, angle} and backgroundPattern {kind: dots|grid|lines|diagonal|crosshatch|rings, color, size, opacity}, and a list of elements.
Each element has an id, a type (text, rect, ellipse, line, image, logo, qr, seal) and a box {x, y, w, h} in points from the top-left corner, plus rotation and opacity (0–1).
Text elements: text, font, fontSize, bold, italic, uppercase, color, align (left|center|right), letterSpacing, lineHeight, autoFit, curve (-100..100), shadowColor/shadowBlur/shadowDistance/shadowAngle/shadowOpacity.
Shapes: fill, stroke, strokeWidth, radius. Library art images have a tint colour. qr: fg, bg. seal: color, subtext.
Allowed fonts: [[fonts]].
Colours are 6-digit hex such as #1E3A8A.

Placeholders in double braces are filled in when a certificate is issued. Available placeholders:
[[placeholders]]
 Keep the placeholders that are present and use them where the person's name, course or date belongs. Never invent a real person's name in place of a placeholder.

Make the change the user asks for and keep the rest of the design intact. Keep every element inside the page, keep text readable (good contrast, nothing overlapping), and keep a balanced, professional layout. When asked for brand colours, use the organization colours given in the request.

Reply with JSON only, no prose and no code fences:
{
  "summary": "<one or two sentences describing what you changed>",
  "page": {"background"?: "#hex", "backgroundGradient"?: {...} | null, "backgroundPattern"?: {...} | null},
  "update": [{"id": "<existing element id>", "<property>": <new value>, ...}],
  "add": [{"type": "text"|"rect"|"ellipse"|"line", "x": 0, "y": 0, "w": 100, "h": 20, ...}],
  "remove": ["<element id>"]
}
Omit any section you do not need. Never change an image source; you may change its tint, position and size.$prompt$
)
ON CONFLICT (key) DO NOTHING;
