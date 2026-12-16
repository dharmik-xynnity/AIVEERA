# AIVEERA guide

AIVEERA is a website for schools, training companies, and other organizations that give certificates. It creates the certificate, sends it to the person, and lets anyone check later that the certificate is real.

This guide explains the whole application in everyday language. You do not need a technical background to follow it.

## What problem it solves

Paper certificates are easy to copy. A recruiter or another school often cannot tell a real one from a fake one.

AIVEERA gives every issued certificate a permanent number, a QR code, and a public page. Anyone who has the number or the QR code can open that page and see whether the certificate is valid, expired, revoked, or replaced. The organization keeps the full history.

## Who uses it

There are four kinds of people.

**Organization admin.** This is the owner of an account for one organization, such as a college or a training company. They can do everything for that organization: issue certificates, manage people, invite staff, and change settings.

**Staff.** These are teammates invited by the admin. They only see the jobs the admin allows. One person might create certificates. Another might only view reports.

**Platform administrator.** This person runs AIVEERA itself, not one school. They approve new organizations, watch for fraud, and manage plans and email wording. They do not issue certificates for a school.

**Anyone on the internet.** They do not need an account. They can open a verification link or scan a QR code and see if a certificate is genuine. They can also report a certificate that looks suspicious.

## How to sign in

People sign in with an email address and a password. There is no Google or Microsoft login.

If an account has extra protection turned on, AIVEERA asks for a six-digit code from an authenticator app after the password. This is called multi-factor authentication, or MFA. Platform settings can require it for organization admins.

Too many wrong passwords lock the account for a short time.

**Forgot password.** The person asks for a reset email and chooses a new password from the link. The link expires.

**New organization.** Someone can register a new organization if the platform allows it. The organization usually stays “pending” until a platform administrator approves it. Pending organizations can prepare templates and drafts. They cannot issue certificates until they are approved.

**Email check.** New users may have to confirm their email before they can sign in, if the platform requires it.

**Invitations.** An admin invites a teammate by email. A new person follows the link, sets a password, and joins. A person who already has an AIVEERA account is added to the extra organization and can switch to it after signing in.

## Try the demo

These accounts are for local practice. The passwords are the demo passwords, not production secrets. A fresh database (`npm run db:migrate`, or `npm run db:reset` to start over) contains only these accounts, the platform settings and the template library — no certificates yet. Pick a design in **Templates → Template library** to begin.

| Who | Email | Password | What you will see |
| --- | --- | --- | --- |
| Platform administrator | admin@aivira.io | Admin@12345! | The admin console |
| ABC Training Institute owner | owner@abc-institute.com | Owner@12345! | A verified organization on the Business plan |
| ABC staff | staff@abc-institute.com | Staff@12345! | A limited staff account |
| Quantum Skills | hello@quantumskills.io | Owner@12345! | An organization still waiting for approval |

The local address is `http://localhost:3000`.

## Where the information is kept

All application records live in a PostgreSQL database named `AIVIRA_DEV`. The structure is defined in `db/postgres/002_schema.sql`; the files `003` to `005` add the settings, demo accounts and default templates. When something changes, only the changed records are written, all together in one step, so a half-finished change is never saved.

## The organization workspace

After sign-in, an organization user lands in their workspace. The left menu groups the work like this.

**Issuance**

- Certificates
- Bulk issuance
- Templates
- Recipients

**Insights**

- Analytics
- Audit log
- Messages

**Organization**

- Team and roles
- API and webhooks
- Settings
- My account

A badge on Certificates shows how many drafts are waiting.

If a person belongs to more than one organization, a workspace switcher appears at the top. Choosing another organization opens that organization’s certificates, people, and settings. Their password stays the same.

Banners appear when something needs attention: the organization is still pending, it is suspended, or the admin still needs to turn on MFA.

## Plans

Each organization is on a plan. The plan decides how many certificates they can issue in a month, how many teammates they can add, and which tools are unlocked.

| Plan | Price | Certificates each month | Team seats | AI credits each month | Extra tools |
| --- | --- | --- | --- | --- | --- |
| Free | $0 | 50 | 1 | 20 | Basic issuance, a taste of AI wording and design |
| Professional | $59 a month, or $590 a year | 1,000 | 5 | 300 | Branding, bulk issuance, email, analytics, advanced templates, AI design tools |
| Business | $229 a month, or $2,290 a year | 10,000 | 25 | 1,000 | Everything in Professional, plus API, webhooks, advanced analytics, custom domain, priority support |
| Enterprise | Quoted | Unlimited | Unlimited | Unlimited (fair use) | Everything in Business, with unlimited volume and AI |

AI features use credits from the organization's monthly allowance: wording or column mapping 1, a data question or audit summary 2, a translation 3, a design request 5 and a design import 10. Credits reset on the 1st of each month. A platform admin can change these numbers (Admin → AI configuration → agent → Credits per use), change a plan's allowance (Admin → Plans), and give an organization extra monthly credits (Admin → Organizations → the organization). Admin tools and the public verification helpers do not use an organization's credits. Admin → AI configuration also shows what AI costs each month, by feature and by organization, compared with plan revenue.

On the billing page, an admin can switch plans. In this build the change happens immediately and no card is charged. It is a practice billing page, not a live payment system.

One plan label is not a finished product yet:

- **Custom domain** can be saved on the organization. Visitors still check certificates on the AIVEERA site.

## Certificates

A certificate is the main record. It has a title, a recipient, dates, a design, and a status.

### Create one certificate

1. Open **Certificates**, then **Issue a certificate**.
2. Choose a template and a type, such as Course Completion or Workshop.
3. Choose who receives it. You can pick groups, search for people, type someone who is not in the directory yet, or mix those.
4. Fill in the title, description, course, grade, issuer name, issue date, and expiry. You can turn expiry off.
5. Add extra fields if you want them sealed into the certificate. These are called metadata. An example is “Batch: March 2026”.
6. Save a draft, or issue it now.

The preview on the right updates as you type. The preview is not the final certificate. The real certificate number, QR code, and seal are created at the moment of issue.

### Issue to many people at once

If you select more than one person, AIVEERA creates one certificate per person with the same title and dates. The names and emails come from each person.

- One person opens that person’s certificate.
- Many people start a bulk job. You can watch it under **Bulk issuance**. Duplicates are skipped.

You can leave one person out of a selected group for this issue only. The group itself does not change. A “Put back” button returns them.

Each person must still fit the monthly limit. If the plan does not have enough room, AIVEERA stops and explains why.

### Statuses

| Status | Meaning |
| --- | --- |
| Draft | Saved, not yet official. It can be edited or deleted. |
| Issued | Official. It has a number, a QR code, and a public page. It cannot be edited. |
| Valid | An issued certificate that has not expired, been revoked, replaced, or suspended. This is what the public sees when everything is fine. |
| Expired | The expiry date has passed. |
| Revoked | Cancelled on purpose. This is permanent. |
| Suspended | Temporarily not valid. It can be unsuspended. |
| Replaced | An older certificate that has a newer one in its place. |

### After it is issued

From the certificate page an authorized person can:

- Download the PDF.
- See the QR code and the public verification link.
- Resend the email, if the plan includes email.
- Suspend it, with a reason.
- Revoke it. A reason is required, and the person must confirm. The reason can be public or private. The recipient can be emailed.
- Replace it. AIVEERA issues a new certificate and marks the old one as replaced. The old public page points people to the new one.

Issued certificates are sealed with a fingerprint. If the important details were changed later, verification can tell.

Drafts do not appear on the public verification page.

## Recipients

Recipients are the people who receive certificates. A recipient has a name, and can also have an email, phone, external ID, department, and program. The external ID is the organization’s own student or employee number.

People are created when you add them, when you import a group, or automatically when you issue a certificate to a new name.

The directory can be searched by name, email, ID, or program. Each person has a page that shows the groups they belong to and the certificates they have received.

On the people list you can select rows and then:

- **Edit department or program** for everyone you selected.
- **Merge duplicates.** The first person you tick is kept. The others are folded into them. Their certificates and group membership move to the person you kept.
- **Delete.** The person leaves the directory and their groups. Certificates that were already issued stay on record, with the name that was printed at the time.

## Groups

A group is a named set of people, such as “March cohort” or “IT”.

You can:

- Create a group and search for members.
- Include another group inside it. Issuing to the parent group includes the people in the child groups. A group cannot contain itself, even through a chain of other groups.
- Import a CSV. The columns are `name, email, department, program`. If the email already exists, that person is reused instead of duplicated. A header row is optional.
- Issue straight from the group. That opens the certificate form with the group already selected.
- Edit or delete the group. Deleting a group does not delete the people.

## Bulk issuance

Bulk issuance is for a spreadsheet. It is available on Professional plans and above.

You upload a CSV or Excel file. AIVEERA checks each row, shows errors, and then runs a job in the background. You can choose to issue immediately, send email, and skip people who already have the same certificate.

The job page shows how many rows succeeded and how many failed.

Issuing from groups on the certificate form uses the same job when there is more than one person. That path does not require the bulk feature. The spreadsheet upload does.

## Templates

A template is the look of the certificate: layout, colors, fonts, border, logo, signatures, seal, QR code, and the words on the page.

An organization can create its own templates, edit them, and archive them. Only active templates appear when issuing.

There is also a platform library of starter designs. An organization can copy a starter into its own templates. A platform administrator manages that library.

The certificate type (Course Completion, Award, and so on) is separate from the visual template. Types are called categories. A platform administrator can turn categories on or off.

## Public verification

Anyone can check a certificate without an account.

They can:

- Scan the QR code.
- Open the link printed on the certificate.
- Type the certificate number on the public site.
- Upload a PDF so AIVEERA can read the number from it.

The result is one of: valid, expired, revoked, replaced, suspended, invalid, or not found.

The public page shows the recipient name, title, organization, dates, and status. It does not show the recipient’s email address. A revocation reason is shown only if the organization chose to make that reason public.

Every check is logged: when it happened, the result, and a rough sense of the device and location. The organization can see these checks in analytics and on the certificate.

If someone thinks a certificate is fake, they can file a fraud report from the public site. A platform administrator reviews those reports.

## Analytics and the audit log

**Analytics** shows how certificates are being checked: how many verifications, which results, and trends. Basic analytics starts on the Professional plan. The Business plan adds a deeper view.

**Audit log** is the history of who did what: issued, revoked, invited a teammate, created an API key, and so on. It can be exported. This is the record you use when someone asks “who changed this?”

## Messages and email

When a certificate is issued, AIVEERA can email the recipient a link to view it. This requires the email feature on the plan, and the organization setting that allows issue emails. Revocation and expiry reminders can also send email.

**Messages**, in the organization menu, is the delivery list for that organization. Each row shows who it was sent to, the subject, the template, and whether it was sent, captured, failed, or bounced.

- **Captured** means email was saved inside AIVEERA because no outside mail server is configured. On a local machine this is normal. There is also a mailbox page for reading those captured messages while developing.
- **Bounced** means the address rejected the message. You can mark a row as bounced by hand. A connected system can also report a bounce through the API. If the mail server returns a permanent “no such mailbox” error, AIVEERA marks it bounced on its own.
- **A/B variants.** A platform administrator can give an email template a second subject and a second body. About half of the sends use the second version. Messages shows how many used A and how many used B. If the second version is left blank, everyone receives the first version.

Expiry reminders run on a schedule. They email people before a certificate expires, on the days the organization chose, such as 30 days and 7 days before.

## Team and permissions

An organization admin can invite teammates up to the plan’s seat limit.

A staff member gets only the permissions that are ticked, for example:

- View certificates
- Create certificates
- Edit drafts
- Issue certificates
- Download certificates
- Revoke and replace certificates
- Manage templates
- Manage recipients
- View reports and analytics

Organization admins have all of those, plus organization settings, team management, API keys, and billing.

An admin can suspend a teammate or remove them from the organization. Removing someone from one organization does not delete them from another organization they also belong to. They cannot change their own status.

## API and webhooks

This area is for the Business plan and above. It lets another system, such as a student database, talk to AIVEERA.

### API keys

An organization admin creates a key under **API & webhooks**. The full key is shown once. After that, AIVEERA only stores a scrambled copy. The key starts with `avk_live_`.

The key is sent as `Authorization: Bearer <key>`.

Each key has scopes, which are permissions for software:

- `verify:read` — check certificates
- `certificates:read` — list certificates, people, groups, and templates
- `certificates:write` — issue, revoke, and change the directory

Public verification of one certificate does not need a key. It is rate-limited so it cannot be hammered.

The signed-in API reference is at `/docs/api`. It is not a public page. It does not print secret values.

Main addresses:

| Action | Address |
| --- | --- |
| Check a certificate | `GET /api/v1/certificates/{id}/verify` |
| List certificates | `GET /api/v1/certificates` |
| Issue a certificate | `POST /api/v1/certificates` |
| Read one certificate | `GET /api/v1/certificates/{id}` |
| Revoke | `POST /api/v1/certificates/{id}/revoke` |
| List or create people | `GET` or `POST /api/v1/recipients` |
| Update or delete one person | `PATCH` or `DELETE /api/v1/recipients/{id}` |
| Merge duplicates | `POST /api/v1/recipients/merge` |
| List or create groups | `GET` or `POST /api/v1/groups` |
| Update or delete one group | `PATCH` or `DELETE /api/v1/groups/{id}` |
| List templates | `GET /api/v1/templates` |
| Report an email bounce | `POST /api/v1/email/bounces` |

### Webhooks

A webhook is a message AIVEERA sends to your system when something happens. Events are:

- certificate issued
- certificate revoked
- certificate replaced
- certificate verified
- certificate expiring

Each message is signed so you can confirm it really came from AIVEERA. Look for the `x-aiveera-event` and `x-aiveera-signature` headers. The signing secret is shown when the webhook is created.

If your system does not answer successfully, AIVEERA tries again after 1 minute, then 5 minutes, then 30 minutes, then 2 hours. The API page lists recent deliveries and has a Retry button. A scheduled job, `POST /api/cron/webhook-retries`, processes the waiting retries. It must be called with the cron secret.

## Organization settings

**Profile.** Name, contact details, address, and registration number.

**Branding.** Logo, colors, the headline on the public verification page, and the footer of emails. Hiding “Powered by AIVEERA” depends on the plan.

**PDF signing certificate.** Every certificate PDF is digitally signed, so Adobe Reader and Foxit show that it is genuine and unchanged; editing the file breaks the signature. By default the platform's certificate signs. On Business and Enterprise an organization can upload its own document-signing certificate (a .p12 or .pfx file and its password) so the PDFs show the organization as the signer. The password is not kept; the private key is stored encrypted. Admins get an email 30 days before the certificate expires; after it expires, PDFs are signed with the platform certificate again until a new one is uploaded.

**Notifications.** Whether to email on issue, email on revoke, and which days before expiry to send a reminder.

**Billing.** The current plan and the practice plan switcher described above.

**My account.** The signed-in person’s name, password, and MFA.

## Platform administrator

Sign in as the platform administrator to open `/admin`. This console is separate from any one organization.

**Organizations.** See every organization, open one, and approve, reject, or suspend it. A note explains the decision to the organization. Suspended organizations cannot issue.

**Users.** See accounts across the platform.

**Certificates and verifications.** Look across all organizations. Repeated failed lookups from one address are flagged, because that pattern can mean someone is guessing certificate numbers.

**Fraud reports.** Open, investigate, resolve, or dismiss a public report.

**Audit logs.** Platform-wide history.

**Template library.** The starter designs organizations can copy.

**Categories.** The certificate types offered in the form.

**Plans.** Edit prices, monthly limits, seat limits, and which tools a plan includes.

**Email templates.** The wording of invitation emails, certificate emails, password resets, and the rest. This is also where an alternate subject and body are saved for A/B sends.

**Email outbox.** Messages captured when no outside mail server is set up.

**PDF signing.** Under Platform and security: whether certificate PDFs are signed, the time-stamp authority (empty for none), and the platform signing certificate (.p12 or .pfx and its password) that signs for every organization without its own. Use a certificate from a certificate authority on the Adobe Approved Trust List so readers trust the signature; until one is uploaded a self-signed certificate is generated, which keeps the PDFs tamper-evident but is shown as an unknown signer. Platform administrators are emailed 30 days before the uploaded certificate expires.

**Platform and security.** Platform name, support email, whether new organizations can register, whether approval is required, whether email confirmation is required, whether admins must use MFA, session length, password rules, lockout, and rate limits. A maintenance banner can be shown to every signed-in user.

Scheduled jobs the platform expects:

| Job | When | Address |
| --- | --- | --- |
| Expiry reminders | Once a day | `POST /api/cron/expiry-reminders` |
| Webhook retries | About once a minute | `POST /api/cron/webhook-retries` |
| PDF signing certificate reminders | Once a day | `POST /api/cron/signing-certificates` |

Both require the header `x-cron-secret`.

## A normal day, start to finish

1. A school registers, or a platform administrator creates the organization.
2. The platform administrator verifies the organization.
3. The owner designs a template, or copies one from the library.
4. The owner adds people, or imports a cohort from a spreadsheet into a group.
5. The owner issues one certificate, or selects the group and issues one certificate per person.
6. The recipient gets an email with a link, if email is turned on.
7. A recruiter scans the QR code and sees “valid”.
8. If the details were wrong, the school replaces the certificate. The old link shows that it was replaced.
9. If the certificate should no longer be trusted, the school revokes it. The public page then says revoked.

## What this build does not do yet

These items are visible in the product, and they are not finished:

- Paying for a plan. Switching plans does not charge a card or create an invoice.
- Serving verification on a customer’s own web domain. The domain can be stored. Checks still happen on the AIVEERA address.
- Running several copies of the app at the same time against one database. One running copy is the supported setup. Each save rewrites the full set of records, which is fine for the current size and is not meant for very large volume on many servers.
- There is no automated test suite. Changes are checked by using the app.

## Words used in the app

| Word | Plain meaning |
| --- | --- |
| Organization | The school, institute, or company that issues certificates |
| Recipient | The person named on a certificate |
| Group | A named list of recipients, used to issue to many people |
| Draft | A certificate that is not official yet |
| Issue | Make the certificate official and public |
| Revoke | Cancel a certificate forever |
| Replace | Issue a corrected certificate and retire the old one |
| Suspend | Pause a certificate without cancelling it forever |
| Verify | Check a certificate on the public page |
| Template | The design of the certificate |
| Scope | What an API key is allowed to do |
| Webhook | A notice AIVEERA sends to another system when something happens |
| Bounce | An email that the destination refused |
| MFA | A second code, after the password, from an authenticator app |
| Audit log | The history of actions taken inside AIVEERA |
