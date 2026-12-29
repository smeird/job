# Project Development Guidelines

This repository must adhere to the following requirements:

1. The supported deployment foundation is Apache as the public proxy, a TypeScript application runtime, and a local MySQL database. Connection details are exposed via environment variables configured in Apache.
2. The MySQL schema must include a dedicated section (for example, a table) for site-wide settings.
3. The application is multi-user. Implement user accounts from the outset and strictly segregate all user content.
4. User authentication is required for user-owned resources.
5. The site should present a modern, welcoming post-login workspace.
6. All new or modified code must include inline documentation comments that explain the purpose of every function or method.

## Change Log
Record all subsequent changes to either the feature set or the look-and-feel requirements here.

- Replaced obsolete PHP, Tailwind, Tabulator, and Highcharts mandates with the current Apache, TypeScript, and MySQL foundation.
- Added a user-scoped application tracker, reusable document library, generated cover letters, contact profiles, selectable AI models, and optional document email delivery.
- Established a light-first professional interface with persistent dark mode and complete mobile workflows.
- Added searchable document management with custom names, recoverable trash, restore controls, and guarded permanent deletion.
- Added server-side OpenAI model discovery with a rate-limited shared cache and user-selectable compatible models.
- Added matching professional DOCX/PDF layouts for generated CVs and cover letters, with synthetic visual-regression fixtures.
- Added immutable re-tailoring revisions with model, emphasis, tone, application relinking, and comparison controls.
- Completed light/dark colour coverage across shared surfaces and added a responsive application timeline with elapsed days, follow-up dates, and attention guidance.
- Simplified the timeline into status-coloured links to application detail pages and made logout explicit across desktop and mobile layouts.
- Added a user-scoped, provenance-aware career evidence library, grounded CV extraction, missing-detail questions, and immutable whole-career tailoring snapshots.
- Added researched experience-led, profile-led, skills-led, and hybrid CV structures with immutable revision storage, plus accessible progress feedback for slow application tasks.
- Added transactional career-role merging, multi-CV fact provenance, explicit role deletion, and role ordering controls.
- Added a restrained accessible icon system and no-advert master-CV creation from immutable, user-scoped career evidence.
- Added rich IM/social link-preview metadata and a document-tuning brand mark used across the header, favicon, touch icon, manifest, and sharing card.
- Reorganised the workspace around Home, Tailor CV, Applications, Documents and Career. The timeline and follow-up filters live with Applications. Home prioritises due follow-ups, saved roles and existing work.
- Added optional advert storage to the tracker and linked the first CV upload, tailoring, saved versions and review without re-entering job details.
- Added source-text inspection, grouped version history, highlighted line differences and editable local cover letters. Manual career import now selects exact lines from a stored CV and archived facts can be restored.
- Replaced the shared presentation with locally hosted fonts, green and cream surfaces, custom artwork, separate passkey registration and sign-in pages and consistent mobile navigation.
- Split the HTTP application into feature routers, shared account-scoped storage and server-rendered views. The application checks the session before mounting workspace routers and validates authenticated form and JSON submissions.
- Merged the cloud PostgreSQL and Nginx deployment with the redesign while retaining Apache and MySQL support. Both deployment paths use the same ownership and session checks.
- Added in-place OpenAI model refresh and optional sample tests beside each selector. A successful refresh replaces the fallback list, and stale choices must be reviewed before drafting.
- Updated Word CVs and cover letters with a shared letterhead, linked contact details, editable styles, aligned dates and page breaks that keep headings and sign-offs with their text.
