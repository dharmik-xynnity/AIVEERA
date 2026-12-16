import { decryptSecret } from "@/lib/ai/secret-box";
import type { LmsIntegration } from "@/lib/types";
import { assertPublicUrl, BlockedHostError } from "@/lib/net/public-host";

/**
 * LMS REST access for completion checks (AV-79). LTI 1.3 does not report course completion or the course grade, so
 * with an API token AIVEERA reads them from the LMS itself:
 *  * Moodle web services: core_enrol_get_enrolled_users, core_completion_get_course_completion_status,
 *    gradereport_user_get_grade_items (course total).
 *  * Canvas REST: course users with enrollments (current score), bulk_user_progress / per-user progress
 *    (module requirements completed).
 */

export interface LearnerStatus {
  completed: boolean;
  /** course total in percent, when the LMS has one */
  grade: number | null;
  /** grade as the LMS shows it ("87.50 %", "B+") */
  gradeText: string | null;
}

export interface CompletedLearner extends LearnerStatus {
  lmsUserId: string;
  name: string;
  email: string | null;
}

export interface CompletionPage {
  learners: CompletedLearner[];
  /** the last learner looked at: the next run continues after it; null when this run reached the end of the course */
  cursor: string | null;
}

export interface LmsApi {
  /** checks the token; returns the site or user name */
  test(): Promise<string>;
  learnerStatus(courseId: string, userId: string): Promise<LearnerStatus>;
  /**
   * Learners who completed the course, at most `limit`. `skip` leaves out learners already handled (saves API calls).
   * Learners are looked at in user-id order starting after `after`, wrapping around, so learners who are not done yet
   * cannot keep the rest of a large course from ever being looked at.
   */
  completions(courseId: string, opts: { skip: (userId: string) => boolean; limit: number; after?: string | null }): Promise<CompletionPage>;
}

export class LmsApiError extends Error {}

type Fetch = typeof fetch;
const TIMEOUT_MS = 20_000;
const round = (n: number) => Math.round(n * 100) / 100;
const byId = (a: string, b: string) => (Number(a) - Number(b)) || a.localeCompare(b);

/** `items` in id order, starting with the first id after `after` and wrapping around. */
export function rotate<T>(items: T[], id: (item: T) => string, after: string | null | undefined): T[] {
  const sorted = [...items].sort((x, y) => byId(id(x), id(y)));
  if (!after) return sorted;
  const i = sorted.findIndex((item) => byId(id(item), after) > 0);
  return i <= 0 ? sorted : [...sorted.slice(i), ...sorted.slice(0, i)];
}

/** Host check before a request; a refused host becomes an LmsApiError. */
async function publicOnly(url: string) {
  try {
    await assertPublicUrl(url);
  } catch (e) {
    throw new LmsApiError(e instanceof BlockedHostError ? e.message : "The LMS address is not valid.");
  }
}

const emailOrNull = (v: unknown) => (typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? v.trim().toLowerCase() : null);

/** Runs `fn` over `items`, `width` at a time. */
async function pool<T, R>(items: T[], width: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

export function moodleApi(baseUrl: string, token: string, fetchImpl: Fetch = fetch): LmsApi {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/webservice/rest/server.php`;
  async function call<T>(fn: string, params: Record<string, string | number> = {}): Promise<T> {
    const body = new URLSearchParams({ wstoken: token, wsfunction: fn, moodlewsrestformat: "json" });
    for (const [k, v] of Object.entries(params)) body.set(k, String(v));
    await publicOnly(endpoint);
    let res: Response;
    try {
      // POST keeps the token out of server access logs; no redirects, they could lead to another host
      res = await fetchImpl(endpoint, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    } catch {
      throw new LmsApiError("Moodle could not be reached. Check the site address.");
    }
    if (!res.ok) throw new LmsApiError(`Moodle answered HTTP ${res.status}.`);
    const data = (await res.json().catch(() => null)) as (T & { exception?: string; errorcode?: string; message?: string }) | null;
    if (!data) throw new LmsApiError("Moodle did not answer with JSON. Check the site address and that REST web services are enabled.");
    if (typeof data === "object" && !Array.isArray(data) && data.exception) {
      throw new LmsApiError(`Moodle ${fn}: ${data.message ?? data.errorcode ?? data.exception}`);
    }
    return data;
  }

  async function grade(courseId: string, userId: string): Promise<Pick<LearnerStatus, "grade" | "gradeText">> {
    const r = await call<{ usergrades?: { gradeitems?: { itemtype?: string; graderaw?: number | null; grademin?: number; grademax?: number; gradeformatted?: string }[] }[] }>(
      "gradereport_user_get_grade_items", { courseid: courseId, userid: userId },
    );
    const total = r.usergrades?.[0]?.gradeitems?.find((g) => g.itemtype === "course");
    if (!total || total.graderaw == null) return { grade: null, gradeText: null };
    const min = Number(total.grademin ?? 0);
    const max = Number(total.grademax ?? 100);
    const pct = max > min ? ((Number(total.graderaw) - min) / (max - min)) * 100 : null;
    return { grade: pct == null ? null : round(pct), gradeText: total.gradeformatted?.trim() || (pct == null ? null : `${round(pct)}%`) };
  }

  async function completed(courseId: string, userId: string): Promise<boolean> {
    const r = await call<{ completionstatus?: { completed?: boolean } }>("core_completion_get_course_completion_status", { courseid: courseId, userid: userId });
    return Boolean(r.completionstatus?.completed);
  }

  return {
    async test() {
      const r = await call<{ sitename?: string; username?: string }>("core_webservice_get_site_info");
      return r.sitename ?? r.username ?? "Moodle";
    },
    async learnerStatus(courseId, userId) {
      const done = await completed(courseId, userId);
      return { completed: done, ...(done ? await grade(courseId, userId) : { grade: null, gradeText: null }) };
    },
    async completions(courseId, { skip, limit, after }) {
      const users = await call<{ id: number; fullname?: string; email?: string; roles?: { shortname?: string }[] }[]>("core_enrol_get_enrolled_users", {
        courseid: courseId,
        "options[0][name]": "onlyactive", "options[0][value]": 1,
        "options[1][name]": "userfields", "options[1][value]": "id,fullname,email,roles",
      });
      const students = rotate((Array.isArray(users) ? users : [])
        .filter((u) => !u.roles?.length || u.roles.some((r) => r.shortname === "student"))
        .filter((u) => !skip(String(u.id))), (u) => String(u.id), after);
      // two API calls per learner: look at a bounded window per run, the next run continues after it
      const window = students.slice(0, Math.max(0, limit) * 4);
      const results = await pool(window, 4, async (u) => {
        const userId = String(u.id);
        if (!(await completed(courseId, userId))) return null;
        return { lmsUserId: userId, name: u.fullname?.trim() ?? "", email: emailOrNull(u.email), completed: true, ...(await grade(courseId, userId)) };
      });
      const learners: CompletedLearner[] = [];
      let looked = 0;
      for (const r of results) {
        if (learners.length >= limit) break;
        looked++;
        if (r) learners.push(r);
      }
      return { learners, cursor: looked && looked < students.length ? String(window[looked - 1]!.id) : null };
    },
  };
}

export function canvasApi(baseUrl: string, token: string, fetchImpl: Fetch = fetch): LmsApi {
  const root = `${baseUrl.replace(/\/+$/, "")}/api/v1`;
  async function get<T>(path: string): Promise<{ data: T; next: string | null }> {
    const url = path.startsWith("http") ? path : `${root}${path}`;
    await publicOnly(url);
    let res: Response;
    try {
      res = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    } catch {
      throw new LmsApiError("Canvas could not be reached. Check the Canvas address.");
    }
    if (res.status === 401) throw new LmsApiError("Canvas rejected the access token.");
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { errors?: { message?: string }[] } | null;
      throw new LmsApiError(`Canvas answered HTTP ${res.status}${body?.errors?.[0]?.message ? `: ${body.errors[0].message}` : "."}`);
    }
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get("link") ?? "")?.[1] ?? null;
    // only follow pagination links on the same Canvas host
    const safeNext = next && new URL(next).origin === new URL(root).origin ? next : null;
    return { data: (await res.json()) as T, next: safeNext };
  }
  async function all<T>(path: string, maxPages = 50): Promise<T[]> {
    const out: T[] = [];
    let url: string | null = path;
    for (let page = 0; url && page < maxPages; page++) {
      const r: { data: T[]; next: string | null } = await get<T[]>(url);
      out.push(...r.data);
      url = r.next;
    }
    return out;
  }
  type Enrollment = { type?: string; grades?: { current_score?: number | null; final_score?: number | null; current_grade?: string | null; final_grade?: string | null } };
  const gradeOf = (enrollments: Enrollment[] | undefined): Pick<LearnerStatus, "grade" | "gradeText"> => {
    const g = enrollments?.find((e) => !e.type || e.type === "StudentEnrollment")?.grades;
    const score = g?.current_score ?? g?.final_score ?? null;
    const letter = g?.current_grade ?? g?.final_grade ?? null;
    return { grade: score == null ? null : round(Number(score)), gradeText: letter ?? (score == null ? null : `${round(Number(score))}%`) };
  };
  const c = encodeURIComponent;

  return {
    async test() {
      const r = await get<{ name?: string }>("/users/self");
      return r.data.name ?? "Canvas";
    },
    async learnerStatus(courseId, userId) {
      const progress = await get<{ completed_at?: string | null }>(`/courses/${c(courseId)}/users/${c(userId)}/progress`);
      if (!progress.data.completed_at) return { completed: false, grade: null, gradeText: null };
      const enrollments = await get<Enrollment[]>(`/courses/${c(courseId)}/enrollments?user_id=${c(userId)}&type[]=StudentEnrollment`);
      return { completed: true, ...gradeOf(enrollments.data) };
    },
    async completions(courseId, { skip, limit, after }) {
      const progress = await all<{ id: number; display_name?: string; progress?: { completed_at?: string | null } }>(`/courses/${c(courseId)}/bulk_user_progress?per_page=100`);
      // completed learners below the minimum grade come back every run: take them in turn, after the last run's
      const done = rotate(progress.filter((p) => p.progress?.completed_at && !skip(String(p.id))).map((p) => String(p.id)), (id) => id, after);
      const taken = done.slice(0, Math.max(0, limit));
      const cursor = taken.length && taken.length < done.length ? taken[taken.length - 1]! : null;
      if (!taken.length) return { learners: [], cursor };
      const users = new Map((await all<{ id: number; name?: string; email?: string; login_id?: string; enrollments?: Enrollment[] }>(
        `/courses/${c(courseId)}/users?enrollment_type[]=student&include[]=email&include[]=enrollments&per_page=100`,
      )).map((u) => [String(u.id), u]));
      const learners = taken.flatMap((id) => {
        const u = users.get(id);
        return u ? [{ lmsUserId: id, name: u.name?.trim() ?? "", email: emailOrNull(u.email) ?? emailOrNull(u.login_id), completed: true, ...gradeOf(u.enrollments) }] : [];
      });
      return { learners, cursor };
    },
  };
}

/** The API client of an integration, or null when it has no API access configured. */
export function lmsApiFor(integration: Pick<LmsIntegration, "platform" | "apiBaseUrl" | "apiToken">, fetchImpl: Fetch = fetch): LmsApi | null {
  if (!integration.apiBaseUrl || !integration.apiToken) return null;
  const token = decryptSecret(integration.apiToken);
  if (integration.platform === "moodle") return moodleApi(integration.apiBaseUrl, token, fetchImpl);
  if (integration.platform === "canvas") return canvasApi(integration.apiBaseUrl, token, fetchImpl);
  return null;
}
