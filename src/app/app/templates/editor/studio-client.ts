"use client";

export type StudioStage = "picking" | "designing" | "reading" | "rebuilding" | "finishing";

export interface StudioStreamResult<T> {
  result?: T;
  error?: string;
  cancelled?: boolean;
}

/**
 * Calls POST /api/ai/studio and follows its newline-delimited JSON stream: stage updates are passed to `onStage`,
 * the final result or error is returned. Aborting `signal` cancels the request (the server stops the AI call).
 */
export async function streamStudio<T>(body: Record<string, unknown>, signal: AbortSignal, onStage: (stage: StudioStage) => void): Promise<StudioStreamResult<T>> {
  let res: Response;
  try {
    res = await fetch("/api/ai/studio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") return { cancelled: true };
    return { error: "Couldn't reach the server. Check your connection and try again." };
  }
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    return { error: j?.error ?? "The design assistant ran into a problem. Try again." };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const event = JSON.parse(line) as { type: string; stage?: StudioStage; error?: string } & Record<string, unknown>;
        if (event.type === "stage" && event.stage) onStage(event.stage);
        else if (event.type === "error") return { error: event.error ?? "Something went wrong." };
        else if (event.type === "result") return { result: event as unknown as T };
      }
    }
  } catch (e) {
    if ((e as Error).name === "AbortError" || signal.aborted) return { cancelled: true };
    return { error: "The connection was interrupted. Try again." };
  }
  return signal.aborted ? { cancelled: true } : { error: "No answer was received. Try again." };
}
