/**
 * Next.js instrumentation: starts the background jobs; every unhandled error in a request (pages, route handlers, server actions) is recorded by
 * the built-in error monitoring (Admin → System health).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("@/lib/services/scheduler");
    startScheduler();
  }
}

export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string },
) {
  // the import must sit inside this compile-time branch so the edge bundle never includes the database driver
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const err = error as Error & { digest?: string };
    // redirect()/notFound() are control flow, not errors
    if (err?.digest && /^NEXT_(REDIRECT|NOT_FOUND|HTTP_ERROR_FALLBACK)/.test(err.digest)) return;
    const { recordError } = await import("@/lib/services/monitoring");
    await recordError({
      kind: "server",
      message: err?.message ?? String(error),
      stack: err?.stack ?? null,
      path: `${request.path}${context?.routeType ? ` (${context.routeType})` : ""}`,
      method: request.method,
      digest: err?.digest ?? null,
    });
  }
}
