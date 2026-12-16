// Core domain model for AIVEERA (mirrors SRS §31 data model, extended).

export type Role = "super_admin" | "org_admin" | "staff";
export type UserStatus = "active" | "suspended" | "invited";

export const STAFF_PERMISSIONS = [
  { key: "certificates.view", label: "View certificates" },
  { key: "certificates.create", label: "Create certificates" },
  { key: "certificates.edit_draft", label: "Edit drafts" },
  { key: "certificates.issue", label: "Issue certificates" },
  { key: "certificates.download", label: "Download certificates" },
  { key: "certificates.revoke", label: "Revoke & replace certificates" },
  { key: "certificates.approve", label: "Approve certificates before issue" },
  { key: "templates.manage", label: "Manage templates" },
  { key: "recipients.manage", label: "Manage recipients" },
  { key: "reports.view", label: "View reports & analytics" },
] as const;

export type StaffPermission = (typeof STAFF_PERMISSIONS)[number]["key"];
export type Permission =
  | StaffPermission
  | "org.manage"
  | "team.manage"
  | "api.manage"
  | "billing.manage";

export interface User {
  id: string;
  name: string;
  email: string;
  /** preferred interface language; null = follow the browser */
  locale?: Locale | null;
  passwordHash: string | null;
  role: Role;
  status: UserStatus;
  organizationId: string | null;
  permissions: StaffPermission[];
  emailVerified: boolean;
  mfaEnabled: boolean;
  mfaSecret: string | null;
  mfaPendingSecret: string | null;
  sessionVersion: number;
  failedLogins: number;
  lockedUntil: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type OrgVerificationStatus = "pending" | "verified" | "suspended" | "rejected";

export interface OrgBranding {
  primaryColor: string;
  accentColor: string;
  verifyHeadline: string;
  emailFooter: string;
  hidePoweredBy: boolean;
}

export interface Organization {
  id: string;
  orgCode: string;
  name: string;
  slug: string;
  logo: string | null; // data URL (png/jpg)
  website: string;
  email: string;
  phone: string;
  address: string;
  /** ISO 3166-1 alpha-2 code from the countries list ("" when not provided) */
  country: string;
  description: string;
  registrationNumber: string;
  verificationStatus: OrgVerificationStatus;
  verificationNote: string | null;
  planId: PlanId;
  billingCycle: "monthly" | "yearly";
  branding: OrgBranding;
  /** extra AI credits per month on top of the plan (granted by a platform administrator) */
  aiExtraCredits: number;
  /** optional per-organization limit overrides (null = use the plan's limit) */
  customCertificateLimit?: number | null;
  customStaffLimit?: number | null;
  customAiCreditsMonthly?: number | null;
  customDomain: string | null;
  customDomainVerified: boolean;
  settings: {
    sendIssueEmail: boolean;
    notifyOnRevoke: boolean;
    expiryReminders: boolean;
    reminderDays: number[];
    publicRevocationReason: boolean;
    /** AV-75: a second person approves certificates before they are issued (missing = off) */
    approval?: ApprovalPolicy;
  };
  createdAt: string;
  updatedAt: string;
}

export type CertLayout = "classic" | "modern" | "minimal" | "elegant";
export type CertFont = "serif" | "sans" | "mono";
export type BorderStyle = "none" | "single" | "double" | "ornate";

export interface Signature {
  name: string;
  designation: string;
  image: string | null;
}

export interface TemplateDesign {
  layout: CertLayout;
  fontFamily: CertFont;
  primaryColor: string;
  accentColor: string;
  textColor: string;
  backgroundColor: string;
  backgroundImage: string | null;
  borderStyle: BorderStyle;
  borderColor: string;
  titleText: string;
  subtitleText: string;
  bodyText: string;
  customText: string;
  footerText: string;
  showLogo: boolean;
  showQr: boolean;
  showCertificateId: boolean;
  showSeal: boolean;
  showOrgName: boolean;
  showExpiry: boolean;
  signatures: Signature[];
  /** Free-form (Canva-style) design. When present it fully defines the certificate artwork. */
  canvas?: CanvasDesign | null;
}

export type FontKey =
  | "serif" | "sans" | "mono"
  | "playfair" | "montserrat" | "cinzel" | "greatvibes" | "dancing" | "lora" | "poppins"
  | "cormorant" | "garamond" | "merriweather" | "baskerville" | "raleway" | "oswald" | "pinyon" | "alexbrush" | "parisienne"
  | "hindvadodara" | "muktavaani" | "notoserifgujarati" | "rasa" | "baloobhai" | "shrikhand";

export type CanvasElementType = "text" | "rect" | "ellipse" | "line" | "image" | "logo" | "qr" | "seal" | "signature";

export interface CanvasElement {
  id: string;
  type: CanvasElementType;
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  locked?: boolean;
  hidden?: boolean;
  // text
  text?: string;
  font?: FontKey;
  fontSize?: number;
  /** text bend: -100 (curves down, smile) … 0 (straight) … 100 (arches up) */
  curve?: number;
  /** text shadow; enabled when shadowColor is set */
  shadowColor?: string | null;
  shadowBlur?: number;
  shadowDistance?: number;
  /** direction the shadow falls, in degrees: 0 = right, 90 = down, 180 = left, 270 = up */
  shadowAngle?: number;
  shadowOpacity?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  align?: "left" | "center" | "right";
  letterSpacing?: number;
  lineHeight?: number;
  uppercase?: boolean;
  autoFit?: boolean;
  // shapes
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number;
  radius?: number;
  // image
  src?: string;
  fit?: "contain" | "cover";
  /** "library" = built-in Studio artwork (icon, graphic shape or emoji); otherwise an uploaded image */
  source?: "upload" | "library";
  /** recolourable SVG source of library vector art (uses currentColor) */
  vector?: string;
  tint?: string;
  emoji?: string;
  // qr
  fg?: string;
  bg?: string;
  // seal
  subtext?: string;
  // signature slot (AV-77): the signatory who signs here; null = not chosen yet
  signatoryId?: string | null;
}

export type PatternKind = "dots" | "grid" | "lines" | "diagonal" | "crosshatch" | "rings";

export interface BackgroundGradient {
  type: "linear" | "radial";
  from: string;
  to: string;
  /** optional middle colour stop */
  via?: string | null;
  /** linear direction in degrees: 0 = left → right, 90 = top → bottom */
  angle: number;
}

export interface BackgroundPattern {
  kind: PatternKind;
  color: string;
  /** spacing between pattern repeats, in points */
  size: number;
  opacity: number;
}

export interface CanvasDesign {
  width: number;
  height: number;
  background: string;
  /** painted over the solid background colour when set */
  backgroundGradient?: BackgroundGradient | null;
  /** decorative pattern layered above the background colour / gradient */
  backgroundPattern?: BackgroundPattern | null;
  backgroundImage: string | null;
  backgroundOpacity: number;
  /** how the background image fills the page */
  backgroundFit?: "cover" | "contain";
  elements: CanvasElement[];
}

export interface CertificateTemplate {
  id: string;
  organizationId: string;
  name: string;
  type: string; // category slug
  description: string;
  status: "active" | "archived";
  design: TemplateDesign;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * When certificates need a second person's approval before they are issued (AV-75).
 * "all": every issue; "bulk": bulk batches only; "templates": certificates that use one of templateIds.
 */
export interface ApprovalPolicy {
  mode: "off" | "all" | "bulk" | "templates";
  templateIds: string[];
}

/** The approval request of a certificate or a bulk batch (AV-75). */
export interface ApprovalRequest {
  requestedBy: string;
  requestedAt: string;
  /** email the recipient once it is approved */
  sendEmail: boolean;
  decision: "approved" | "rejected" | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** the approver's comment; required when rejecting */
  comment: string | null;
  /** on a certificate: the bulk batch it is approved with (null = approved on its own) */
  batchId?: string | null;
}

export type StoredCertStatus = "draft" | "pending_approval" | "pending_signatures" | "scheduled" | "issued" | "revoked" | "suspended" | "replaced" | "invalid";
export type EffectiveStatus =
  | "draft"
  | "pending_approval"
  | "pending_signatures"
  | "scheduled"
  | "valid"
  | "expired"
  | "revoked"
  | "suspended"
  | "replaced"
  | "invalid";

export interface Certificate {
  id: string;
  certificateNumber: string;
  organizationId: string;
  templateId: string;
  recipientId: string;
  recipientName: string;
  recipientEmail: string | null;
  recipientExternalId: string | null;
  title: string;
  description: string;
  type: string;
  courseName: string | null;
  courseDuration: string | null;
  grade: string | null;
  credentialLevel: string | null;
  metadata: Record<string, string>;
  issuerName: string;
  issuerDesignation: string;
  issuedAt: string; // YYYY-MM-DD
  expiresAt: string | null; // YYYY-MM-DD
  status: StoredCertStatus;
  design: TemplateDesign; // frozen snapshot at issuance
  certificateHash: string | null;
  signature: string | null;
  verificationUrl: string;
  replacedById: string | null;
  replacesId: string | null;
  revokedAt: string | null;
  /** user id, or "api" when revoked through an API key */
  revokedBy?: string | null;
  revocationReason: string | null;
  revocationPublic: boolean;
  suspendedReason: string | null;
  verificationCount: number;
  lastVerifiedAt: string | null;
  emailSentAt: string | null;
  remindersSent: number[];
  batchId: string | null;
  createdBy: string;
  issuedBy: string | null;
  issuedTimestamp: string | null;
  /** position in the organization's revocation status list (Open Badges credential); null until a credential is signed */
  statusListIndex?: number | null;
  /** latest approval request (AV-75); a rejected certificate is back in draft and keeps the approver's comment here */
  approval?: ApprovalRequest | null;
  scheduledFor?: string | null;
  scheduleTimezone?: string | null;
  scheduleId?: string | null;
  scheduleSendEmail?: boolean;
  /** signatories of the certificate and their signatures (AV-77); null when the design has no signature slots */
  signatures?: CertificateSignature[] | null;
  /** the signing request (AV-77): who sent it for signing and whether the recipient is emailed once it is issued */
  signing?: { requestedBy: string; requestedAt: string; sendEmail: boolean } | null;
  createdAt: string;
  updatedAt: string;
}

/** A person who signs an organization's certificates (AV-77). */
export interface Signatory {
  id: string;
  organizationId: string;
  name: string;
  designation: string;
  /** where signing requests go when the signatory is not a team member (lower case) */
  email: string | null;
  /** team member who signs in the app; null = signs through an emailed link */
  userId: string | null;
  /** saved signature (PNG or JPEG data URL), offered when signing */
  signatureImage: string | null;
  active: boolean;
  /** emailed signing links still valid (SHA-256 of the token) */
  signLinks: { hash: string; expiresAt: string }[];
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One signatory's signature on a certificate (AV-77). */
export interface CertificateSignature {
  id: string;
  /** signature slots of the design this signature fills */
  slotIds: string[];
  signatoryId: string;
  /** name and designation when requested (shown on the certificate and the verification page) */
  name: string;
  designation: string;
  status: "pending" | "signed";
  requestedAt: string;
  /** when the signatory was first told; null = not told yet (bulk batches are told once the batch is ready) */
  notifiedAt: string | null;
  remindersSent: number;
  lastReminderAt: string | null;
  signedAt: string | null;
  /** user id of a team member, or "link" for an emailed link */
  signedBy: string | null;
  /** the captured signature (PNG or JPEG data URL) */
  image: string | null;
  /** earlier signatories of this slot, replaced by an admin */
  replaced?: { signatoryId: string; name: string; at: string; by: string }[];
}

/** Ed25519 key pair that signs an organization's Open Badges 3.0 credentials (credential_signing_keys). */
export type LmsPlatform = "moodle" | "canvas" | "lti";

/** An LTI 1.3 tool registration: one LMS an organization connected (AV-79). */
export interface LmsIntegration {
  id: string;
  organizationId: string;
  name: string;
  platform: LmsPlatform;
  /** platform values copied from the LMS */
  issuer: string;
  clientId: string;
  deploymentIds: string[];
  authLoginUrl: string;
  authTokenUrl: string;
  jwksUrl: string;
  /** the tool's own RSA key (published at /lti/{id}/jwks.json) */
  toolKeyId: string;
  toolPublicJwk: { kty: "RSA"; n: string; e: string };
  /** PKCS#8 PEM, encrypted with the platform secret (secret-box) */
  toolPrivateKey: string;
  /** LMS API access for the scheduled completion check (Moodle web service, Canvas REST) */
  apiBaseUrl: string | null;
  /** encrypted with the platform secret */
  apiToken: string | null;
  apiTokenHint: string | null;
  syncEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  active: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An LMS course and the template its certificates use (AV-79). */
export interface LmsCourse {
  id: string;
  organizationId: string;
  integrationId: string;
  /** LTI context id, from launches */
  contextId: string | null;
  /** course id in the LMS API (Moodle course id, Canvas course id) */
  lmsCourseId: string | null;
  title: string;
  /** null = not mapped yet: nothing is issued */
  templateId: string | null;
  /** certificate title; null = the course title */
  certificateTitle: string | null;
  /** minimum course grade in percent; null = completion is enough */
  minGrade: number | null;
  sendEmail: boolean;
  active: boolean;
  lastLaunchAt: string | null;
  lastSyncAt: string | null;
  /** LMS user id the last completion check stopped after (the next run continues there) */
  syncCursor?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One learner's certificate for one LMS course (AV-79). Unique per course and learner: the duplicate guard. */
export interface LmsIssuance {
  id: string;
  organizationId: string;
  integrationId: string;
  courseId: string;
  lmsUserId: string;
  recipientName: string;
  recipientEmail: string | null;
  grade: string | null;
  source: "launch" | "sync";
  status: "issued" | "failed";
  certificateId: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface SigningKey {
  id: string;
  organizationId: string;
  algorithm: "Ed25519";
  /** public key as a JWK (kty OKP, crv Ed25519, x) */
  publicJwk: { kty: "OKP"; crv: "Ed25519"; x: string };
  /** PKCS#8 PEM, encrypted with the platform secret (secret-box) */
  privateKey: string;
  /** retired keys stay published so earlier credentials keep verifying */
  status: "active" | "retired";
  createdAt: string;
  retiredAt: string | null;
}

/**
 * X.509 certificate that signs certificate PDFs (PAdES, AV-70): an organization's own certificate uploaded as a
 * .p12, or the platform's generated default (organizationId null).
 */
export interface PdfSigningCertificate {
  id: string;
  /** null for the platform's default certificate */
  organizationId: string | null;
  subject: string;
  issuer: string;
  serialNumber: string;
  /** SHA-256 of the certificate (hex) */
  fingerprint: string;
  /** certificates as base64 DER, leaf first */
  chain: string[];
  /** PKCS#8 PEM, encrypted with the platform secret (secret-box) */
  privateKey: string;
  notBefore: string;
  notAfter: string;
  source: "uploaded" | "generated";
  /** replaced and removed certificates are kept for the record but no longer sign */
  status: "active" | "replaced" | "removed";
  uploadedBy: string | null;
  createdAt: string;
  endedAt: string | null;
  /** when the admins were told it expires soon */
  reminderSentAt: string | null;
}

export interface Recipient {
  id: string;
  organizationId: string;
  name: string;
  email: string | null;
  phone: string | null;
  externalId: string | null;
  department: string | null;
  program: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A named set of recipients in one organization, used to issue the same certificate to many people. */
export interface RecipientGroup {
  id: string;
  organizationId: string;
  name: string;
  description: string;
  recipientIds: string[];
  /** Other groups whose members are included when this group is issued. */
  childGroupIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** Access to one organization. A person can hold several, and switches the active one. */
export interface Membership {
  id: string;
  userId: string;
  organizationId: string;
  role: "org_admin" | "staff";
  status: UserStatus;
  permissions: StaffPermission[];
  createdAt: string;
  updatedAt: string;
}

export type VerificationMethod = "qr" | "id" | "url" | "api" | "pdf";
export type VerificationResult =
  | "valid"
  | "expired"
  | "revoked"
  | "replaced"
  | "suspended"
  | "invalid"
  | "not_found";

export interface VerificationLog {
  id: string;
  certificateId: string | null;
  certificateNumber: string;
  organizationId: string | null;
  method: VerificationMethod;
  result: VerificationResult;
  verifiedAt: string;
  ipAddress: string;
  userAgent: string;
  device: "desktop" | "mobile" | "tablet" | "bot" | "api";
  country: string;
}

export interface AuditLog {
  id: string;
  userId: string | null;
  userName: string | null;
  organizationId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  certificateNumber: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  previousValue: unknown;
  newValue: unknown;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export type ApiScope = "verify:read" | "certificates:read" | "certificates:write";

export interface ApiKey {
  id: string;
  organizationId: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: ApiScope[];
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  requestCount: number;
}

export const WEBHOOK_EVENTS = [
  "certificate.issued",
  "certificate.revoked",
  "certificate.replaced",
  "certificate.verified",
  "certificate.expiring",
  "certificate.approval_requested",
  "certificate.approved",
  "certificate.rejected",
  "certificate.scheduled",
  "schedule.ran",
  "schedule.paused",
  "schedule.canceled",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export interface Webhook {
  id: string;
  organizationId: string;
  url: string;
  events: WebhookEvent[];
  secret: string;
  active: boolean;
  createdAt: string;
  lastDeliveryAt: string | null;
  failureCount: number;
}

export interface WebhookDelivery {
  id: string;
  webhookId: string;
  organizationId: string;
  event: WebhookEvent;
  statusCode: number | null;
  success: boolean;
  durationMs: number;
  error: string | null;
  payload: string;
  attempt: number;
  nextRetryAt: string | null;
  createdAt: string;
}

export interface EmailMessage {
  id: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  template: string;
  organizationId: string | null;
  status: "sent" | "failed" | "captured" | "bounced";
  transport: "ses" | "smtp" | "outbox";
  /** Which subject and body were used when the template has an alternate. */
  variant: "A" | "B" | null;
  error: string | null;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  active: boolean;
}

/** The plans the platform ships with; "free" and "enterprise" are system plans that stay active. */
export type BuiltinPlanId = "free" | "professional" | "business" | "enterprise";
/** Any plan id: a built-in one or one added in Admin → Plans. */
export type PlanId = string;
/** active: offered to new customers; inactive: hidden from new customers; retired: removed, kept for organizations on it. */
export type PlanStatus = "active" | "inactive" | "retired";
export type PlanFeature =
  | "custom_branding"
  | "bulk"
  | "email_delivery"
  | "analytics"
  | "advanced_analytics"
  | "advanced_templates"
  | "api"
  | "webhooks"
  | "custom_domain"
  | "priority_support"
  | "open_badges"
  | "pdf_signing"
  | "lms_integration";

export interface Plan {
  id: PlanId;
  name: string;
  description: string;
  priceMonthly: number | null;
  priceYearly: number | null;
  certificateLimit: number; // per month, -1 = unlimited
  staffLimit: number; // -1 unlimited
  features: PlanFeature[];
  highlight: boolean;
  /** AI credits included per calendar month; -1 = unlimited (fair use), 0 = no AI */
  aiCreditsMonthly: number;
  /** whether new customers can choose it (organizations already on it keep it whatever the status) */
  status: PlanStatus;
  /** order on the pricing page; also places the plan among the built-in tiers for template access */
  sortOrder: number;
  /** false: hidden from customers (pricing page, Plan & billing) while still active and assignable by administrators */
  listed: boolean;
}

export interface EmailTemplate {
  key: string;
  name: string;
  description: string;
  subject: string;
  body: string;
  subjectB?: string | null;
  bodyB?: string | null;
  variables: string[];
  updatedAt: string;
}

export interface BulkJob {
  id: string;
  organizationId: string;
  type: "bulk_issue";
  status: "queued" | "processing" | "scheduled" | "completed" | "failed" | "canceled";
  scheduledFor?: string | null;
  scheduleTimezone?: string | null;
  templateId: string;
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  errors: { row: number; message: string }[];
  certificateIds: string[];
  options: { issue: boolean; sendEmail: boolean };
  /** set when the batch has to be approved before its certificates are issued (AV-75) */
  approval?: ApprovalRequest | null;
  createdBy: string;
  createdAt: string;
  completedAt: string | null;
}

export interface FraudReport {
  id: string;
  certificateNumber: string;
  reporterName: string | null;
  reporterEmail: string | null;
  reason: string;
  details: string;
  status: "open" | "investigating" | "resolved" | "dismissed";
  resolution: string | null;
  ipAddress: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AuthToken {
  id: string;
  type: "email_verify" | "password_reset" | "invite";
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface PlatformSettings {
  platformName: string;
  supportEmail: string;
  salesEmail: string;
  allowRegistration: boolean;
  requireOrgVerification: boolean;
  requireEmailVerification: boolean;
  enforceMfaForPrivileged: boolean;
  sessionHours: number;
  passwordMinLength: number;
  maxFailedLogins: number;
  verifyRateLimitPerMinute: number;
  apiRateLimitPerMinute: number;
  notFoundThreshold: number;
  maintenanceBanner: string;
  /** super administrators must enrol MFA before using the admin console */
  requireMfaForPlatformAdmins: boolean;
  /** days to keep records; 0 = keep forever */
  retentionAuditDays: number;
  retentionVerificationDays: number;
  retentionEmailDays: number;
  retentionWebhookDays: number;
  retentionDeletedDays: number;
  /** write purged rows to a compressed archive file first */
  retentionArchive: boolean;
  /** email the support address when a new error appears */
  errorAlertsEnabled: boolean;
  /** digitally sign certificate PDFs (PAdES, AV-70) */
  pdfSigningEnabled: boolean;
  /** RFC 3161 time-stamp authority for PDF signatures; empty = no time-stamps */
  pdfTsaUrl: string;
}

/** A design in the platform-wide template library, curated by super administrators and offered to every organization. */
export interface PlatformTemplate {
  id: string;
  name: string;
  description: string;
  /** gallery category, e.g. "Awards", "Classic" */
  category: string;
  /** default certificate type (category slug) for templates created from it */
  type: string;
  status: "draft" | "published" | "archived";
  /** lowest plan that may use this design */
  minPlan: PlanId;
  featured: boolean;
  /** ordering within the gallery (lower first) */
  sortOrder: number;
  canvas: CanvasDesign;
  /** key of the built-in design this was seeded from; null for templates created by administrators */
  builtinKey: string | null;
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

/** In-memory view of the database (see lib/db/store.ts). Each array maps to one table. */
export interface Database {
  settings: PlatformSettings;
  users: User[];
  memberships: Membership[];
  organizations: Organization[];
  templates: CertificateTemplate[];
  certificates: Certificate[];
  recipients: Recipient[];
  recipientGroups: RecipientGroup[];
  /** log rows waiting to be written with the current change (logs are read with SQL: src/lib/db/logs.ts) */
  newVerificationLogs: VerificationLog[];
  newAuditLogs: AuditLog[];
  apiKeys: ApiKey[];
  webhooks: Webhook[];
  newEmails: EmailMessage[];
  /** statements to run in the same transaction as the current change */
  sql: { text: string; params: unknown[] }[];
  categories: Category[];
  plans: Plan[];
  emailTemplates: EmailTemplate[];
  jobs: BulkJob[];
  fraudReports: FraudReport[];
  tokens: AuthToken[];
  retiredNumbers: string[];
  /** platform template library (platform_templates) */
  platformTemplates?: PlatformTemplate[];
  /** AI configuration (ai_settings, ai_providers, ai_agents) */
  aiSettings: AiSettings;
  aiProviders: AiProvider[];
  aiAgents: AiAgent[];
  aiModelPrices: AiModelPrice[];
  aiPublicUsage: AiPublicUsage[];
  /** countries offered in dropdowns (maintained by platform administrators) */
  countries: Country[];
  /** daily AI usage per organization and agent (credit metering) */
  aiOrgUsage: AiOrgUsage[];
  aiCreditPacks: AiCreditPack[];
  aiCreditPurchases: AiCreditPurchase[];
  /** Open Badges signing keys (credential_signing_keys) */
  signingKeys: SigningKey[];
  /** PDF signing certificates (pdf_signing_certificates) */
  pdfSigningCertificates: PdfSigningCertificate[];
  /** people who sign certificates (signatories, AV-77) */
  signatories: Signatory[];
  /** LTI 1.3 LMS connections, their courses and what they issued (AV-79) */
  lmsIntegrations: LmsIntegration[];
  lmsCourses: LmsCourse[];
  lmsIssuances: LmsIssuance[];
}

export type Locale = "en" | "es" | "fr" | "hi" | "gu";

export interface AiOrgUsage {
  day: string;
  organizationId: string;
  agentKey: string;
  requests: number;
  credits: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface AiCreditPack {
  id: string;
  name: string;
  credits: number;
  priceUsd: number;
  active: boolean;
  sortOrder: number;
  updatedAt: string;
}

/** Extra AI credits bought by an organization; valid until expiresAt (end of that calendar month). */
export interface AiCreditPurchase {
  id: string;
  organizationId: string;
  packId: string | null;
  packName: string;
  credits: number;
  priceUsd: number;
  purchasedBy: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface Country {
  /** ISO 3166-1 alpha-2 code, e.g. "US" */
  code: string;
  name: string;
  active: boolean;
  updatedAt: string;
}

export type AiProtocol = "anthropic" | "openai";
export type AiReasoningEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface AiSettings {
  enabled: boolean;
  dailyRequestsPerOrg: number;
  /** per visitor IP, for public AI features (document check, verification assistant) */
  publicRequestsPerHour: number;
  updatedAt: string;
  updatedBy: string | null;
}

/** A connection to an AI platform. The API key is stored encrypted and never leaves the server. */
export interface AiProvider {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string | null;
  apiKeyEncrypted: string | null;
  apiKeyHint: string | null;
  defaultModel: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A named AI task used by an application feature; chooses the provider, model and instructions. */
export interface AiAgent {
  key: string;
  name: string;
  description: string;
  providerId: string;
  /** null = the provider's default model */
  model: string | null;
  systemPrompt: string;
  maxTokens: number;
  temperature: number | null;
  reasoningEffort: AiReasoningEffort | null;
  /** credits an organization uses per run (0 = platform cost) */
  creditCost: number;
  enabled: boolean;
  updatedAt: string;
}

/** USD per million tokens for a model id (also applies to ids that start with it). */
export interface AiModelPrice {
  model: string;
  inputPerMtok: number;
  outputPerMtok: number;
  updatedAt: string;
}

/** Daily totals for public AI features (not tied to an organization). */
export interface AiPublicUsage {
  day: string;
  agentKey: string;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}
