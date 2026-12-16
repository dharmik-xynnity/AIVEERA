/**
 * Smart data checks for bulk issuance. Rule-based and run in the browser, so recipient data is never sent anywhere.
 * They flag things that validation allows but that usually indicate a mistake.
 */

export interface DataCheck {
  rows: number[];
  kind: "capitals" | "spacing" | "email" | "similar" | "date";
  message: string;
}

const EMAIL_TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmal.com": "gmail.com", "gamil.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmail.co": "hotmail.com", "yaho.com": "yahoo.com", "yahooo.com": "yahoo.com", "yahoo.co": "yahoo.com",
  "outlok.com": "outlook.com", "outllok.com": "outlook.com", "outlook.co": "outlook.com", "iclod.com": "icloud.com", "icloud.co": "icloud.com",
};

function levenshtein(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export function runDataChecks(rows: { row: number; valid: boolean; input: Record<string, unknown> }[]): DataCheck[] {
  const checks: DataCheck[] = [];
  const named: { row: number; name: string; key: string }[] = [];
  const today = new Date().toISOString().slice(0, 10);

  for (const r of rows) {
    if (!r.valid) continue;
    const name = String(r.input.recipientName ?? "");
    if (name.length > 3 && /[A-Z]/.test(name) && name === name.toUpperCase()) {
      checks.push({ rows: [r.row], kind: "capitals", message: `"${name}" is in capitals — it will print exactly like this.` });
    } else if (name.length > 3 && /[a-z]/.test(name) && name === name.toLowerCase()) {
      checks.push({ rows: [r.row], kind: "capitals", message: `"${name}" is all lower case — check the capitalisation.` });
    }
    if (/\s{2,}/.test(name) || name !== name.trim()) checks.push({ rows: [r.row], kind: "spacing", message: `"${name}" has extra spaces.` });
    const email = String(r.input.recipientEmail ?? "").toLowerCase();
    const domain = email.split("@")[1];
    if (domain && EMAIL_TYPOS[domain]) checks.push({ rows: [r.row], kind: "email", message: `Email domain "${domain}" looks like a typo of ${EMAIL_TYPOS[domain]}.` });
    const issued = String(r.input.issuedAt ?? "");
    if (issued && issued > today) checks.push({ rows: [r.row], kind: "date", message: `Issue date ${issued} is in the future.` });
    const key = name.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");
    if (key.length >= 5) named.push({ row: r.row, name, key });
  }

  // near-duplicate names (e.g. "Jon Smith" / "John Smith") — compared within the same first letter to stay fast
  const byLetter = new Map<string, typeof named>();
  for (const n of named) byLetter.set(n.key[0], [...(byLetter.get(n.key[0]) ?? []), n]);
  let similar = 0;
  for (const group of byLetter.values()) {
    for (let i = 0; i < group.length && similar < 50; i++) {
      for (let j = i + 1; j < group.length && similar < 50; j++) {
        const a = group[i], b = group[j];
        if (a.key === b.key) continue; // exact duplicates are already reported by validation
        if (levenshtein(a.key, b.key, 2) <= (Math.min(a.key.length, b.key.length) >= 8 ? 2 : 1)) {
          checks.push({ rows: [a.row, b.row], kind: "similar", message: `"${a.name}" and "${b.name}" look alike — the same person typed twice?` });
          similar += 1;
        }
      }
    }
  }
  return checks;
}
