export const BULK_FIELDS = [
  { key: "recipientName", label: "Recipient name", required: true, aliases: ["name", "full name", "recipient", "student name", "recipient name"] },
  { key: "recipientEmail", label: "Recipient email", required: false, aliases: ["email", "e-mail", "recipient email", "mail"] },
  { key: "recipientExternalId", label: "Recipient ID", required: false, aliases: ["id", "student id", "employee id", "recipient id", "external id"] },
  { key: "title", label: "Certificate title", required: false, aliases: ["title", "certificate", "certificate title"] },
  { key: "courseName", label: "Course / program", required: false, aliases: ["course", "program", "programme", "course name"] },
  { key: "courseDuration", label: "Duration", required: false, aliases: ["duration", "hours", "course duration"] },
  { key: "grade", label: "Grade / score", required: false, aliases: ["grade", "score", "result"] },
  { key: "credentialLevel", label: "Credential level", required: false, aliases: ["level", "credential level"] },
  { key: "issuedAt", label: "Issue date", required: false, aliases: ["issue date", "issued", "date", "issued at"] },
  { key: "expiresAt", label: "Expiration date", required: false, aliases: ["expiry", "expiration", "expires", "expiry date", "expiration date"] },
  { key: "description", label: "Description", required: false, aliases: ["description", "details"] },
] as const;
export type BulkFieldKey = (typeof BULK_FIELDS)[number]["key"];
