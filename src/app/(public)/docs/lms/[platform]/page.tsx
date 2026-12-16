import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";

export const metadata = {
  title: "LMS setup guide",
  robots: { index: false, follow: false },
};

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-slate-200 py-8">
      <h2 className="flex items-center gap-3 text-lg font-semibold text-slate-900">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-sm text-white">{n}</span>{title}
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  );
}

const Path = ({ children }: { children: React.ReactNode }) => <span className="font-medium text-slate-800">{children}</span>;
const Mono = ({ children }: { children: React.ReactNode }) => <code className="mono rounded bg-slate-100 px-1 py-0.5 text-xs">{children}</code>;

function Moodle() {
  return (
    <>
      <h1 className="text-4xl font-semibold tracking-tight">Connect Moodle</h1>
      <p className="mt-3 max-w-3xl text-slate-600">Learners who complete a Moodle course receive their AIVEERA certificate automatically. Tested with Moodle 4.1 to 4.5. You need a Moodle site administrator and an AIVEERA organization admin on the Business plan or higher.</p>

      <Step n={1} title="Add the connection in AIVEERA">
        <p>In AIVEERA, open <Path>Settings → Integrations</Path>, choose <Path>Moodle</Path>, give the connection a name and add it. The page that opens lists the values Moodle needs (tool URL, login URL, keyset URL).</p>
      </Step>

      <Step n={2} title="Register AIVEERA as an external tool in Moodle">
        <p>In Moodle, go to <Path>Site administration → Plugins → Activity modules → External tool → Manage tools</Path> and choose <Path>configure a tool manually</Path>.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><Path>Tool name</Path>: for example “AIVEERA certificates”.</li>
          <li><Path>Tool URL</Path>: the tool URL from AIVEERA.</li>
          <li><Path>LTI version</Path>: LTI 1.3. <Path>Public key type</Path>: Keyset URL, with the <Path>Public keyset</Path> URL from AIVEERA.</li>
          <li><Path>Initiate login URL</Path> and <Path>Redirection URI(s)</Path>: the values from AIVEERA.</li>
          <li><Path>Tool configuration usage</Path>: “Show in activity chooser and as a preconfigured tool”.</li>
          <li><Path>Privacy</Path>: share the launcher&apos;s name with the tool “Always”, share the launcher&apos;s email “Always”. Without the name AIVEERA cannot issue the certificate; without the email it cannot be emailed.</li>
          <li>Services (grades, memberships) are not needed.</li>
        </ul>
        <p>Save, then open the tool&apos;s <Path>View configuration details</Path> (the list icon on the tool card).</p>
      </Step>

      <Step n={3} title="Copy Moodle's values into AIVEERA">
        <p>In the connection in AIVEERA, type your Moodle site address and press <Path>Fill in the URLs</Path>. Check that they match Moodle&apos;s configuration details:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><Path>Platform ID</Path> = your site address, e.g. <Mono>https://moodle.example.edu</Mono></li>
          <li><Path>Client ID</Path> and <Path>Deployment ID</Path>: copy them from Moodle.</li>
          <li><Path>Authentication request URL</Path> <Mono>…/mod/lti/auth.php</Mono>, <Path>Access token URL</Path> <Mono>…/mod/lti/token.php</Mono>, <Path>Public keyset URL</Path> <Mono>…/mod/lti/certs.php</Mono>.</li>
        </ul>
        <p>Save and press <Path>Test connection</Path>.</p>
      </Step>

      <Step n={4} title="Add the link to each course">
        <p>In the course, turn editing on and add an <Path>External tool</Path> activity using the AIVEERA tool, named for example “Get your certificate”.</p>
        <p>Make it available only to learners who completed the course: in the activity&apos;s <Path>Restrict access</Path>, add a restriction <Path>Activity completion</Path> for the last activity (or <Path>Course completion</Path> if your site has the plugin), and hide it entirely when the restriction is not met.</p>
        <p>Open the link once yourself as a teacher: the course then appears in AIVEERA. Choose its <Path>certificate template</Path> there. Learners who open the link afterwards receive their certificate at once.</p>
      </Step>

      <Step n={5} title="Optional: automatic completion check (no click needed)">
        <p>With a web-service token, AIVEERA checks course completion and the course grade itself, issues certificates every 15 minutes to learners who never opened the link, and can require a minimum grade.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><Path>Site administration → Advanced features</Path>: enable web services. <Path>Server → Web services → Manage protocols</Path>: enable REST.</li>
          <li>Create a user (e.g. “aiveera-service”) and give it a system role with <Mono>webservice/rest:use</Mono>, <Mono>moodle/course:view</Mono>, <Mono>moodle/course:viewparticipants</Mono>, <Mono>moodle/user:viewdetails</Mono>, <Mono>moodle/course:useremail</Mono>, <Mono>report/completion:view</Mono> and <Mono>moodle/grade:viewall</Mono>.</li>
          <li><Path>Server → Web services → External services</Path>: add a service with the functions <Mono>core_webservice_get_site_info</Mono>, <Mono>core_enrol_get_enrolled_users</Mono>, <Mono>core_completion_get_course_completion_status</Mono> and <Mono>gradereport_user_get_grade_items</Mono>, and authorise the user.</li>
          <li><Path>Server → Web services → Manage tokens</Path>: create a token for the user and service.</li>
          <li>In AIVEERA, paste the token under <Path>Automatic completion check</Path>, turn the check on and save. Each course needs its Moodle course ID (the <Mono>id=</Mono> number in the course address); courses added by a launch have it already.</li>
        </ol>
        <p>Keep the link locked even with the check on. If the LMS cannot be reached when a learner opens the link, AIVEERA relies on that lock and issues the certificate. With a minimum grade it waits instead: the attempt is logged as failed and retried.</p>
        <p>The course must have <Path>completion tracking</Path> with course completion criteria. Moodle records completion with its scheduled task, so a certificate can follow completion by a few minutes.</p>
      </Step>
    </>
  );
}

function Canvas() {
  return (
    <>
      <h1 className="text-4xl font-semibold tracking-tight">Connect Canvas</h1>
      <p className="mt-3 max-w-3xl text-slate-600">Learners who complete a Canvas course receive their AIVEERA certificate automatically. Works with Instructure-hosted Canvas and self-hosted Canvas. You need a Canvas account admin and an AIVEERA organization admin on the Business plan or higher.</p>

      <Step n={1} title="Add the connection in AIVEERA">
        <p>In AIVEERA, open <Path>Settings → Integrations</Path>, choose <Path>Canvas</Path>, give the connection a name and add it. The page that opens shows a <Path>Configuration URL</Path>.</p>
      </Step>

      <Step n={2} title="Create an LTI developer key in Canvas">
        <p>In Canvas, go to <Path>Admin → (your account) → Developer Keys → + Developer Key → + LTI Key</Path>.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><Path>Key name</Path>: “AIVEERA certificates”. <Path>Redirect URIs</Path>: the redirection URI from AIVEERA.</li>
          <li><Path>Method</Path>: Enter URL, with the configuration URL from AIVEERA. It sets the login and launch URLs, the public key, the placements, privacy level “public” (name and email) and the custom fields <Mono>canvas_user_id</Mono> and <Mono>canvas_course_id</Mono>.</li>
        </ul>
        <p>Save, switch the key <Path>On</Path> and copy its <Path>Client ID</Path> (the number in the Details column).</p>
      </Step>

      <Step n={3} title="Install the app and copy the values into AIVEERA">
        <p>In <Path>Admin → Settings → Apps → View App Configurations → + App</Path> choose <Path>By Client ID</Path> and paste the client ID. After installing, open the app&apos;s menu → <Path>Deployment Id</Path> and copy it.</p>
        <p>In the connection in AIVEERA, press <Path>Fill in the URLs</Path> (Instructure-hosted Canvas), then enter the <Path>Client ID</Path> and the <Path>Deployment ID</Path>. For self-hosted Canvas, use your own address for the issuer and the endpoints <Mono>/api/lti/authorize_redirect</Mono>, <Mono>/login/oauth2/token</Mono> and <Mono>/api/lti/security/jwks</Mono>. Save and press <Path>Test connection</Path>.</p>
        <p>Canvas test and beta environments use the issuers <Mono>https://canvas.test.instructure.com</Mono> and <Mono>https://canvas.beta.instructure.com</Mono>.</p>
      </Step>

      <Step n={4} title="Add the link to each course">
        <p>In the course&apos;s <Path>Modules</Path>, add the last module item: <Path>External tool → AIVEERA certificates</Path>, named for example “Get your certificate”.</p>
        <p>Lock it until the course is done: give the earlier modules <Path>requirements</Path> and set them as <Path>prerequisites</Path> of the module that holds the link.</p>
        <p>Open the link once yourself as a teacher: the course then appears in AIVEERA. Choose its <Path>certificate template</Path> there. Learners who open the link afterwards receive their certificate at once.</p>
      </Step>

      <Step n={5} title="Optional: automatic completion check (no click needed)">
        <p>With an access token, AIVEERA reads course progress and the current score itself, issues certificates every 15 minutes to learners who never opened the link, and can require a minimum grade.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Create a token for an account that can see the courses&apos; students, progress and grades (e.g. a dedicated admin user): <Path>Account → Settings → + New Access Token</Path>, or an API developer key for your institution.</li>
          <li>In AIVEERA, enter your Canvas address (e.g. <Mono>https://school.instructure.com</Mono>) and the token under <Path>Automatic completion check</Path>, turn the check on and save.</li>
          <li>Each course needs its Canvas course ID (the number after <Mono>/courses/</Mono> in its address); courses added by a launch have it already.</li>
        </ol>
        <p>A learner counts as having completed the course when Canvas shows all module requirements done (<Mono>completed_at</Mono>). The minimum grade is compared with the course&apos;s current score.</p>
        <p>Keep the link locked even with the check on. If the LMS cannot be reached when a learner opens the link, AIVEERA relies on that lock and issues the certificate. With a minimum grade it waits instead: the attempt is logged as failed and retried.</p>
      </Step>
    </>
  );
}

/** Setup guides for the LMS integration (AV-79). */
export default async function LmsGuide({ params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  if (platform !== "moodle" && platform !== "canvas") notFound();
  const session = await getSession();
  if (!session) redirect(`/login?next=/docs/lms/${platform}`);
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <p className="mb-6 text-sm text-slate-500">
        <Link href="/app/settings/integrations" className="hover:text-slate-900">Settings → Integrations</Link>
        {" · "}
        <Link href={`/docs/lms/${platform === "moodle" ? "canvas" : "moodle"}`} className="hover:text-slate-900">{platform === "moodle" ? "Canvas guide" : "Moodle guide"}</Link>
      </p>
      {platform === "moodle" ? <Moodle /> : <Canvas />}
      <section className="border-t border-slate-200 py-8 text-sm leading-relaxed text-slate-600">
        <h2 className="text-lg font-semibold text-slate-900">What to expect</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          <li>One certificate per learner and course: opening the link again, or the automatic check finding the learner later, shows the same certificate.</li>
          <li>Approvals and signatories apply as for any certificate: the learner is told it is being prepared and receives it by email once it is issued.</li>
          <li>Anything that could not be issued (no template chosen, plan limit reached, grade missing) is listed under <Path>Activity</Path> in the connection with the reason, and can be retried there.</li>
          <li>Every certificate the integration issues is in the audit log as “Certificate issued by LMS integration”.</li>
        </ul>
      </section>
    </div>
  );
}
