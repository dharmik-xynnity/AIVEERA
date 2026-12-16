"use client";

import { useTr } from "#tr";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

/** Re-runs the status checks every minute while the page is visible, and on demand. */
export function StatusRefresh({ checkedAt }: { checkedAt: string }) {
  const tr = useTr();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [time, setTime] = useState("");

  // local time, formatted in the browser so it is the visitor's clock
  useEffect(() => {
    setTime(new Date(checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  }, [checkedAt]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") start(() => router.refresh());
    }, 60_000);
    return () => clearInterval(id);
  }, [router]);

  return (
    <div className="flex items-center gap-3 text-[13px] text-slate-500">
      <span>{time ? tr("Last checked {0}", time) : tr("Checking…")}</span>
      <button type="button" onClick={() => start(() => router.refresh())} disabled={pending} className="btn-secondary btn-sm">
        <RefreshCw className={cn("h-3.5 w-3.5", pending && "animate-spin")} />
        {tr("Refresh")}
      </button>
    </div>
  );
}
