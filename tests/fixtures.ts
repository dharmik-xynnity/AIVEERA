import { DEFAULT_PLANS, DEFAULT_SETTINGS } from "@/lib/defaults";
import type { AiAgent, Certificate, Database, Organization, User } from "@/lib/types";

/** A minimal in-memory database for unit tests. */
export function makeDb(overrides: Partial<Database> = {}): Database {
  return {
    settings: { ...DEFAULT_SETTINGS },
    users: [], memberships: [], organizations: [], templates: [], certificates: [], recipients: [], recipientGroups: [],
    newVerificationLogs: [], newAuditLogs: [], newEmails: [], sql: [], apiKeys: [], webhooks: [], categories: [],
    plans: DEFAULT_PLANS.map((p) => ({ ...p })), emailTemplates: [], jobs: [], fraudReports: [], tokens: [], retiredNumbers: [],
    platformTemplates: [],
    aiSettings: { enabled: true, dailyRequestsPerOrg: 100, publicRequestsPerHour: 20, updatedAt: new Date().toISOString(), updatedBy: null },
    aiProviders: [], aiAgents: [], aiModelPrices: [], aiPublicUsage: [], countries: [], aiOrgUsage: [], aiCreditPacks: [], aiCreditPurchases: [], signingKeys: [], pdfSigningCertificates: [], signatories: [],
    lmsIntegrations: [], lmsCourses: [], lmsIssuances: [],
    ...overrides,
  };
}

const now = () => new Date().toISOString();

export function makeOrg(id: string, extra: Partial<Organization> = {}): Organization {
  return {
    id, orgCode: `ORG-${id}`, name: `Org ${id}`, slug: id, logo: null, website: "", email: `${id}@example.com`, phone: "", address: "", country: "US",
    description: "", registrationNumber: "", verificationStatus: "verified", verificationNote: null, planId: "professional", billingCycle: "monthly",
    branding: { primaryColor: "#1d4ed8", accentColor: "#b8860b", verifyHeadline: "", emailFooter: "", hidePoweredBy: false }, aiExtraCredits: 0,
    customDomain: null, customDomainVerified: false,
    settings: { sendIssueEmail: true, notifyOnRevoke: true, expiryReminders: true, reminderDays: [30, 7], publicRevocationReason: true },
    createdAt: now(), updatedAt: now(), ...extra,
  };
}

export function makeUser(id: string, orgId: string | null, extra: Partial<User> = {}): User {
  return {
    id, name: `User ${id}`, email: `${id}@example.com`, passwordHash: null, role: orgId ? "org_admin" : "super_admin", status: "active",
    organizationId: orgId, permissions: [], emailVerified: true, mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, sessionVersion: 1,
    failedLogins: 0, lockedUntil: null, lastLoginAt: null, createdAt: now(), updatedAt: now(), ...extra,
  } as User;
}

export function makeAgent(key: string, creditCost: number): AiAgent {
  return { key, name: key, description: "", providerId: "p", model: "m", systemPrompt: "x".repeat(20), maxTokens: 1000, temperature: null, reasoningEffort: null, creditCost, enabled: true, updatedAt: now() };
}

export function makeCertificate(id: string, orgId: string, number: string): Certificate {
  return { id, certificateNumber: number, organizationId: orgId, status: "issued", replacedById: null, replacesId: null } as unknown as Certificate;
}
