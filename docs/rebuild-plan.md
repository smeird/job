# Job Tune workflow review

The main task is to turn a real work history into an application the candidate can verify, submit and follow up. The original screens exposed most features independently. A user who had already saved a job had to enter it again in the CV builder, and the dashboard continued to explain setup once the user had applied.

## What changed

| Previous obstacle | Implemented behaviour |
| --- | --- |
| Two equally prominent sign-in and registration forms | Separate passkey actions with a short explanation and a way to add a backup from Settings. |
| Four setup cards and six counters ahead of the work | Direct Word upload on a first visit. Later visits surface due follow-ups, open jobs, recent files and relevant next steps. |
| Saved roles and job-specific documents were separate tasks | Save an optional advert with the role. **Save and tailor** carries it through first upload and review. A linked pack opens the existing application. |
| Selecting a source could mean leaving a partly completed form | One builder handles CV and career sources. Users can upload a different CV while keeping the form in memory. |
| The generated change summary was difficult to check | The review uses the export layout for previews and offers source, advert and revision comparisons. Highlighted lines show wording changes for the candidate to verify. |
| Repeated full-size document cards with deletion controls | One searchable list groups versions and separates the primary task from downloads, rename and trash. Users can inspect the source text before tailoring. |
| Career import depended on access to AI | A user can select exact source lines, assign them to a role and build a master CV without a provider. Server-side selection resolves line numbers against the user's own CV. |
| Follow-ups were separate from the application itself | Application details allow progress changes and a one-click submission date. A shared list and timeline retain search terms and filters. |

## Where the code lives

- `src/index.ts` sets up Express and mounts the public and authenticated routes. `src/auth.ts` handles passkeys, sessions and form protection.
- `src/shell.ts` and `src/view.ts` provide common navigation, controls and formatting. Feature views are separate from the HTTP handlers in `src/*-routes.ts`.
- `src/dashboard.ts` and `src/onboarding.ts` select the home content. `src/applications.ts` defines date and reminder behaviour.
- `src/tailor-draft.ts` handles provider and local drafting. `src/tailor-store.ts` saves a revision and conditionally links it to an application. A concurrent change leaves the newer application link intact.
- `styles/app.css` imports the shared and feature styles. Run `npm run css:build` after changes and include the generated `public/app.css`.

## Upgrade and verification

Apply `database/migrations/0012_application_description.sql` using `npm run db:migrate` before starting this release. The new column is nullable. Existing job records retain their previous data. Existing packs keep the exact advert and source snapshots used to produce them.

Run `npm run check` and `npm run build`. For a browser check, use a separate test database, a synthetic Word CV and a localhost passkey.

1. Create an account, sign out and sign back in. Save a contact name and check the name on Home.
2. Save a role with its advert. Choose **Save and tailor** and upload the first CV. Confirm the job, company and description are still present.
3. Create documents, open the source comparison and download Word and PDF. Edit the letter locally or repeat tailoring with a different emphasis when AI is configured. Check that both versions remain available.
4. Follow the linked application, mark it applied, set a reminder and check Home. Close the job and verify the reminder clears.
5. Import selected CV lines into a role, archive and restore a fact, then generate a master CV. Inspect its text and download it.
6. Rename and search for a file, move it to trash and restore it. Confirm another account cannot view or change it.
