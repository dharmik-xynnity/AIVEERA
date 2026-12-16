"use client";

export function PrintButton({ children }: { children: React.ReactNode }) {
  return (
    <button className="btn-secondary" onClick={() => window.print()}>
      {children}
    </button>
  );
}
