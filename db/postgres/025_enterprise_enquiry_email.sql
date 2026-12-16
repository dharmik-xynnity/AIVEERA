-- Email template for Enterprise sales enquiries (AV-48).
INSERT INTO email_templates (key, name, description, subject, body, variables)
VALUES (
  'enterprise_enquiry',
  'Enterprise sales enquiry',
  'Sent to the sales email when a visitor or organization requests the Enterprise plan.',
  'New Enterprise enquiry from {{organizationName}}',
  'A new Enterprise plan enquiry was submitted on {{platformName}}.

Name: {{name}}
Work email: {{workEmail}}
Organization: {{organizationName}}
Expected certificates / month: {{expectedCertsPerMonth}}
Team seats: {{seats}}

Message:
{{message}}

[[Review in Admin|{{adminUrl}}]]',
  ARRAY['platformName', 'name', 'workEmail', 'organizationName', 'expectedCertsPerMonth', 'seats', 'message', 'adminUrl']
)
ON CONFLICT (key) DO NOTHING;
