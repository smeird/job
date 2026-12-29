# Job Tune

Job Tune helps people prepare a CV and cover letter for a real job, check the result against their experience, and keep track of the application. It uses server-rendered TypeScript and Express. The cloud deployment uses Nginx and PostgreSQL. Apache with MySQL is also supported.

## Getting started

- **Have a job in mind?** Open Applications, add the company and title, paste the advert and choose **Save and tailor**. You can upload a Word CV at that point.
- **Already have a CV?** Upload a `.docx` file of up to 8 MB from Home. You can review the extracted text in Documents before drafting.
- **Starting from your work history?** Add roles and facts in Career, then create a master CV. You can also import selected lines from existing CVs without AI.

The review page lets you check both documents, compare the source and previous versions, and download PDF or Word files. Home shows applications that need follow-up. The timeline is under Applications.

For upgrades, run `npm run db:migrate` before starting this version. Migration `0012_application_description.sql` adds optional job advert storage. See the [workflow review and verification guide](docs/rebuild-plan.md) for the rationale and browser checks.

## What works now

- Phishing-resistant WebAuthn passkeys and server-side database sessions.
- User-isolated, versioned `.docx` CV uploads; the original file and extracted text are retained separately.
- Job-description paste, factual AI tailoring, a clear review summary, and separate stored tailored outputs.
- Immutable re-tailoring revisions with selectable models, researched experience/profile/skills/hybrid CV structures, balanced/management/technical/impact emphasis, professional tone controls, optional presentation guidance, and side-by-side comparison.
- Word and PDF downloads share the same content and document structure. Editable Word CVs and cover letters use a matching letterhead, clickable contact details and native Word styles.
- A mobile-ready job application tracker with status, submission age, explicit follow-up dates, job links, notes, and linked source/tailored documents.
- A searchable application list and timeline with stage filters, direct progress updates and an ordered follow-up queue.
- A user-scoped career evidence database with roles, categorised facts, CV provenance, missing-detail questions, and manual confirmation controls.
- One-click master-CV creation without a job advert or AI charge, using every active stored fact verbatim and retaining the exact evidence/contact snapshot.
- Rich IM/social link previews with a dedicated Job Tune sharing card, product description, favicon, touch icon, and installable-app manifest.
- A branded, accessible progress overlay for long-running tailoring, grounded extraction, upload, document creation, model discovery, and email tasks, with reduced-motion support and duplicate-submission protection.
- A whole-career CV builder that selects pertinent facts across roles and retains the exact evidence snapshot used for every generated pack.
- A reusable document library, generated cover letters, contact profile, selectable AI models with account-aware catalogue refresh, and optional Word-document email delivery.
- Searchable document management with custom names, recoverable trash, restore, and guarded permanent deletion.
- A safe no-key local fallback: it preserves the original CV verbatim, identifies matching terms already in it, and labels the output as `local_fallback`.

The AI prompt treats the selected CV or saved career history as the factual authority. Check each change against the source before using the documents.

### CV structures

The tailoring forms offer four allow-listed document frameworks. **Experience-led** is the conservative default: relevant employment is presented in reverse chronological order without a generic profile. **Profile-led** starts with a concise, job-specific professional summary whose every claim must be supported by the source. **Skills-led** groups evidenced transferable capabilities before a concise employment timeline. **Hybrid achievement-led** combines a factual profile and selected achievements with full reverse-chronological history.

These options reflect guidance from the [Oxford Careers Service](https://www.careers.ox.ac.uk/cvs), the [University of Edinburgh Careers Service](https://careers.ed.ac.uk/cvs-and-applications/building-your-cv), the [Open University](https://help.open.ac.uk/how-to-write-a-cv-curriculum-vitae/choose-right-type-of-cv), and the [UK National Careers Service](https://nationalcareers.service.gov.uk/careers-advice/cv-sections). Their shared themes are clear sections, evidence, relevance, concise bullets, and reverse chronology for conventional CVs; skills-based or combination structures are useful when transferable capability needs greater prominence. Academic and creative CV formats are not presented as superficial style choices because they require specialist content models that Job Tune does not yet store.

Frameworks change structure and prominence only. Unsupported optional sections are omitted, and profile-led output cannot invent ambitions, desired progression, or career goals. The selected framework is saved with each immutable revision and can be changed during re-tailoring for direct comparison.

Long-running requests use an indeterminate progress state instead of a fabricated percentage. Keep the tab open while the server waits for AI, SMTP, document processing or model discovery. The interface disables repeat submissions and restores the controls on browser-history navigation.

An existing application pack can be re-tailored from its review page, the document library, or a linked tracked application. Each run uses the original CV or saved career snapshot and the stored job description. It saves the result as a new version. The selected model, framework, emphasis, tone, optional guidance, change summary, CV, and cover letter are stored with that revision. Starting from a tracked application also offers to update only that application's document link after the new revision succeeds. Revision history supports side-by-side model and presentation comparison without overwriting earlier files.

The application timeline calculates whole calendar days from the recorded submission date. An optional next follow-up date creates a due or overdue reminder; when no date is set, an unanswered application in the `Applied` state joins the attention queue after 14 days. Longer-wait guidance is deliberately phrased as a decision prompt, not a prediction about an employer. Closed applications remain visible but do not generate reminders.

Career evidence is segregated by user and organised into roles, factual excerpts, user-confirmed additions, and optional gap questions. CV extraction uses a strict structured response, but the server still independently rejects any imported role block or fact excerpt that cannot be found in the original stored CV text. Imported facts retain their source document name and excerpt. Editing an imported fact deliberately converts it into a user-confirmed statement. Questions are prompts only and never become evidence until the user supplies and saves an answer.

Use **Career → Manage roles** when different CV imports describe the same employment period differently. A confirmed merge keeps the selected destination role, fills only its missing metadata, moves all distinct facts, CV sources, and questions, and combines exact duplicates. Facts can retain provenance from multiple CV versions. Roles can also be reordered for whole-career generation or permanently deleted after an explicit `DELETE` confirmation. Merge and deletion never alter the immutable evidence snapshots stored with previously generated application packs.

The whole-career builder links the new version to an active master CV and uses all active career evidence as its factual source. It saves an immutable `career_snapshot` with the resulting application pack. Re-tailoring a career-built pack uses that same stored snapshot, so later career edits do not silently change an existing revision or undermine model comparisons.

Use **Documents → Create master CV** (or the matching Career action) to build a general-purpose CV without a job advert. This deterministic builder includes every active career fact, preserves each fact's wording, and uses the selected emphasis only to order evidence within a role. It creates a normal reusable master-CV version with Word and PDF downloads, saves the exact career and contact snapshots used, and does not require or charge an AI provider.

Word exports use a single A4 column. CVs separate roles from employers, align dates at the right margin and allow long lists to break between achievements. Letters keep the closing with the signature and omit the footer on the first page. These styles apply to tailored downloads, Word email attachments and newly created master CVs. Uploaded originals and existing master CV files retain their saved formatting.

Both renderers use only the supplied profile and account details. Run `npm run documents:samples` to create non-personal Word and PDF examples under ignored `tmp/docs/`.

Document deletion is recoverable by default: **Move to trash** hides an item without removing its stored file or links. Permanent deletion is available only from Trash and requires typing `DELETE`. A master CV cannot be permanently deleted while any tailored application pack still depends on it.

## Local verification

```bash
cp .env.example .env
# Create the job_tune MySQL database and an account with access to it first.
npm install
npm run db:migrate
npm run dev
```

To bind the server only to the local machine, set `LISTEN_HOST=127.0.0.1`. Open `http://localhost:3000`, create an account, and upload a `.docx` CV. Use the same hostname configured in `WEBAUTHN_RP_ID`; `127.0.0.1` and `localhost` are different passkey identities. `npm run check` runs the TypeScript type checker and `npm run build` emits `dist/`.

## Passkey sign-in

Set `AUTH_SECRET` to a random value containing at least 32 characters. In production, set `WEBAUTHN_RP_ID` to the public hostname (for example `job.smeird.com`) and `WEBAUTHN_ORIGIN` to the exact HTTPS origin (for example `https://job.smeird.com`). These values bind every registration and authentication signature to this site.

New users create a discoverable passkey after entering their email. Returning users sign in without typing an email. User verification is required, so authenticators use Face ID, Touch ID, Windows Hello, a device PIN, or a security key. Signed-in users can add another passkey at `/passkeys`; keeping a second passkey is strongly recommended because there is no insecure password fallback.

Passkeys require HTTPS on public deployments. `localhost` is supported for local development; passkeys created for localhost are separate from those created for the production domain.

When upgrading an account created before passkeys, keep its existing session open, deploy the migration, visit `/passkeys`, and register a credential before signing out. An existing account without either an active session or a registered passkey requires an administrator-assisted recovery; the public registration endpoint will not allow someone to claim an existing email address.

## AI configuration

`OPENAI_API_KEY` is optional. Supply it to the Node service through the protected deployment environment. `OPENAI_MODEL` is the preferred default. `OPENAI_MODELS` is a comma-separated fallback list used before the first successful refresh or when discovery is disabled. The examples start with `gpt-6-luna`. If upgrading, review any existing overrides against [OpenAI's deprecation list](https://developers.openai.com/api/docs/deprecations).

With a key configured, use **Settings → AI drafting → Refresh models** or the same control beside the model selector in tailoring, revisions or career import. Refresh reads the [OpenAI project catalogue](https://developers.openai.com/api/reference/resources/models/methods/list) without generating text. It excludes specialised models, dated snapshots and aliases past their shutdown date. A complete, non-empty list replaces the fallbacks. A failed refresh leaves the previous list intact. The shared `site_settings` cache contains model IDs and dates only. The key stays on the server.

**Test model** checks the selected model with a short, fixed sample using the same Responses API and [strict JSON output](https://developers.openai.com/api/docs/guides/structured-outputs) as drafting and career extraction. The test may incur API charges. It sends no CV, profile or advert. It checks the response format and cannot guarantee the quality or completion of a full draft. **Save model** changes only the signed-in user's default.

`OPENAI_MODEL_DISCOVERY` defaults to `true`. Set it to `false` to turn off refresh and testing. `OPENAI_MODEL_REFRESH_MINUTES` sets the shared refresh interval (five minutes by default). Each Node process reuses recent test results per model for that interval and temporarily removes models explicitly rejected by OpenAI. Timeouts, rate limits and inconclusive responses leave models available.

Without an API key, users can edit their career history and create a master CV. A single-CV check keeps the source wording and lets users write a cover letter or start from a template. Automatic extraction and job-specific whole-career generation require AI. Manual selection of up to 50 CV lines per save remains available.

## Document email

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` to allow a signed-in user to send a tailored CV and cover letter as Word attachments. The cloud relay also accepts `SMTP_USERNAME` and `SMTP_TLS=true` for required STARTTLS. Delivery is capped at 20 messages per user per day and the database records only the recipient, selected document flags, and time—not the email body or attachment content.

## PostgreSQL cloud deployment

The [systemd unit](deploy/job.service) runs the app on loopback behind [Nginx](deploy/job.nginx.conf). Keep credentials in the host’s protected environment file. Use `DB_ENGINE=postgresql` and the appropriate `DB_PORT`. When the engine is omitted, port 5432 selects PostgreSQL and other ports select MySQL.

Run `npm run db:migrate` with a schema owner connection before switching releases. PostgreSQL scripts in `database/postgresql` run in one transaction. The runner recognises the imported migration history through `0011_cv_frameworks.sql` and skips the bootstrap. Migration 0012 adds the optional advert, restores defaults and owner-scoped links for new writes, and advances identity sequences only where imported records require it. The runtime account can stay unprivileged.

Back up the database and retain the previous build. Test and build the new checkout before restarting the job service, then check HTTPS sign-in, static assets and the database connection. No proxy reload is needed for application-only changes.

## Apache deployment

Use [deploy/apache/job-tune.conf.example](deploy/apache/job-tune.conf.example) as a starting point. It assumes Apache reverse-proxies to a separately supervised Node process running `npm run start`. Set real database and session values in protected Apache configuration; never commit them. Enable Apache's `proxy`, `proxy_http`, and `headers` modules, terminate TLS in the production virtual host, and set `X-Forwarded-Proto` to `https` there.

Set `PUBLIC_ORIGIN` to the exact public HTTPS origin (for example `https://job.smeird.com`) so IM and social preview metadata uses absolute production URLs. It falls back to `WEBAUTHN_ORIGIN` when omitted. The 1200×630 sharing image and the document-with-tuning-controls icon are served locally; no third-party branding or tracking service is used.

## Post-deploy update

After `git pull --ff-only`, run this from the repository checkout:

```bash
npm run deploy:production
```

It uses `npm ci` to install exactly the dependency versions in `package-lock.json`, builds the local Tailwind stylesheet, type-checks and compiles the TypeScript application, then runs the idempotent SQL migration files. It does not print `.env` or Apache environment values, and the deployed interface does not depend on Tailwind's browser CDN.

The repository deliberately does not assume a Node service or Apache unit name. After the script finishes, restart the Node process with the server's existing supervisor. To include known restart operations in the same command without adding their names to the repository, set commands in the shell running the deploy:

```bash
JOB_TUNE_RESTART_COMMAND='sudo systemctl restart your-node-service' \
JOB_TUNE_APACHE_RELOAD_COMMAND='sudo systemctl reload your-apache-service' \
npm run deploy:production
```

Only set the Apache command when the virtual-host configuration changed; ordinary application releases only need the Node process restarted. Preview project commands without changing dependencies, the database, or services with `npm run deploy:dry-run`.

## Rebuild guardrails

- Keep every user-owned resource scoped by `user_id` and enforce that scope in queries.
- Require authentication before upload, tailoring, review, or download.
- Treat the source CV as the factual authority; surface every material change for review.
- Keep credentials in Apache/environment configuration, never in Git.
