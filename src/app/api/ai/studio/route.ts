import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb, mutate } from "@/lib/db/store";
import { canvasSchema } from "@/lib/certificate/design-schema";
import { actorContext } from "@/lib/services/audit";
import { libraryForAdmin, libraryForOrg } from "@/lib/services/template-library";
import { aiCreditBlock, requestsToday } from "@/lib/ai/credits";
import { AiError } from "@/lib/ai/providers";
import { designAssist, importDesign, STUDIO_AGENTS, type StudioStage } from "@/lib/ai/studio-designer";
import { recordAiRun } from "@/lib/ai/usage";
import type { CanvasDesign } from "@/lib/types";

/**
 * POST /api/ai/studio — Studio design assistant and design import, streamed as newline-delimited JSON:
 *   {"type":"stage","stage":"picking"} … {"type":"result", …} | {"type":"error","error":"…"}
 * Closing the request (the Cancel button) aborts the AI provider call; cancelled runs use no credits.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const assistSchema = z.object({
  kind: z.literal("assist"),
  prompt: z.string().trim().min(3, "Describe what you would like.").max(1500),
  canvas: canvasSchema,
  history: z.array(z.object({ prompt: z.string().max(1500), summary: z.string().max(1000) })).max(20),
});
const importSchema = z.object({
  kind: z.literal("import"),
  image: z.string().max(15_000_000, "The file is too large (max 10 MB).").regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Upload a PNG, JPG or PDF file."),
  note: z.string().trim().max(500).default(""),
  rights: z.literal(true, { message: "Confirm you have the right to use this design." }),
});
const bodySchema = z.discriminatedUnion("kind", [assistSchema, importSchema]);

const PLATFORM_ORG = { name: "Your Organization", branding: { primaryColor: "#1d4ed8", accentColor: "#b8860b", verifyHeadline: "", emailFooter: "", hidePoweredBy: false } };

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return Response.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
  const isPlatform = session.user.role === "super_admin";
  if (!isPlatform && (!session.org || !hasPermission(session.user, "templates.manage"))) {
    return Response.json({ error: "You don't have permission to edit templates." }, { status: 403 });
  }
  let body: z.infer<typeof bodySchema>;
  try {
    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
    body = parsed.data;
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const db = await getDb();
  const org = isPlatform ? null : session.org!;
  const agentKey = body.kind === "assist" ? STUDIO_AGENTS.designer : STUDIO_AGENTS.importer;
  if (org) {
    const limit = db.aiSettings.dailyRequestsPerOrg;
    if (requestsToday(db, org.id) >= limit) return Response.json({ error: `Your organization has reached today's safety limit of ${limit} AI requests. Try again tomorrow.` }, { status: 429 });
    const block = aiCreditBlock(db, org, agentKey);
    if (block) return Response.json({ error: block }, { status: 402 });
  }

  const encoder = new TextEncoder();
  const started = Date.now();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        if (req.signal.aborted) return;
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { /* client went away */ }
      };
      const onStage = (stage: StudioStage) => send({ type: "stage", stage, elapsedMs: Date.now() - started });
      try {
        const actor = await actorContext(session.user);
        if (body.kind === "assist") {
          const result = await designAssist(db, {
            prompt: body.prompt, canvas: body.canvas as CanvasDesign, history: body.history,
            org: org ?? PLATFORM_ORG, library: org ? libraryForOrg(db, org) : libraryForAdmin(db),
          }, { signal: req.signal, onStage });
          await mutate((d) => recordAiRun(d, actor, {
            org: org ? d.organizations.find((o) => o.id === org.id) ?? null : null,
            agentKey, auditAction: "ai.design_assist", model: result.usage.models.at(-1),
            inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
            cacheReadTokens: result.usage.cacheReadTokens, cacheWriteTokens: result.usage.cacheWriteTokens, costUsd: result.usage.costUsd,
            metadata: { prompt: body.prompt.slice(0, 300), template: result.templateName, durationMs: Date.now() - started },
          }));
          send({ type: "result", kind: "assist", canvas: result.canvas, summary: result.summary, templateName: result.templateName, skipped: result.skipped });
        } else {
          const image = Buffer.from(body.image.slice(body.image.indexOf(",") + 1), "base64");
          const result = await importDesign(db, { image, note: body.note, org: org ?? PLATFORM_ORG }, { signal: req.signal, onStage });
          await mutate((d) => recordAiRun(d, actor, {
            org: org ? d.organizations.find((o) => o.id === org.id) ?? null : null,
            agentKey, auditAction: "ai.design_import", model: result.usage.models.at(-1),
            inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens,
            cacheReadTokens: result.usage.cacheReadTokens, cacheWriteTokens: result.usage.cacheWriteTokens, costUsd: result.usage.costUsd,
            metadata: { imageBytes: image.length, elements: result.canvas.elements.length, crops: result.crops, skipped: result.skipped, durationMs: Date.now() - started },
          }));
          send({ type: "result", kind: "import", canvas: result.canvas, summary: result.summary, skipped: result.skipped, crops: result.crops });
        }
      } catch (error) {
        if (error instanceof AiError && error.code === "cancelled") {
          // the user cancelled: nothing recorded or charged
        } else if (error instanceof AiError) {
          send({ type: "error", error: error.message });
        } else {
          console.error("[ai] studio request failed", error);
          send({ type: "error", error: "The design assistant ran into a problem. Try again." });
        }
      } finally {
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });

  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
