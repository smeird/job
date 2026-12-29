-- PostgreSQL 18. Keep existing adverts, evidence and timestamps unchanged.
-- The application migration runner executes this file in a single transaction.
ALTER TABLE public.job_applications
    ADD COLUMN IF NOT EXISTS job_description text,
    ALTER COLUMN status SET DEFAULT 'interested',
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;

-- The imported schema omitted the defaults that the application relies on
-- when it omits optional columns from new rows.
ALTER TABLE public.users
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.sessions
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.webauthn_challenges
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.webauthn_credentials
    ALTER COLUMN signature_counter SET DEFAULT 0,
    ALTER COLUMN backed_up SET DEFAULT 0,
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.user_profiles
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.user_preferences
    ALTER COLUMN theme SET DEFAULT 'system',
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.site_settings
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.schema_migrations
    ALTER COLUMN applied_at SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE public.cv_documents
    ALTER COLUMN source_mode SET DEFAULT 'upload',
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.tailored_cvs
    ALTER COLUMN source_mode SET DEFAULT 'cv',
    ALTER COLUMN revision_number SET DEFAULT 1,
    ALTER COLUMN tailoring_focus SET DEFAULT 'balanced',
    ALTER COLUMN tailoring_tone SET DEFAULT 'professional',
    ALTER COLUMN cv_framework SET DEFAULT 'experience_led',
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.document_metadata
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.sent_document_emails
    ALTER COLUMN included_cv SET DEFAULT 1,
    ALTER COLUMN included_cover_letter SET DEFAULT 1,
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE public.career_roles
    ALTER COLUMN is_current SET DEFAULT 0,
    ALTER COLUMN display_order SET DEFAULT 0,
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.career_facts
    ALTER COLUMN category SET DEFAULT 'other',
    ALTER COLUMN user_confirmed SET DEFAULT 0,
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.career_questions
    ALTER COLUMN status SET DEFAULT 'open',
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
    ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.career_imports
    ALTER COLUMN role_count SET DEFAULT 0,
    ALTER COLUMN fact_count SET DEFAULT 0,
    ALTER COLUMN question_count SET DEFAULT 0,
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.career_fact_sources
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE public.career_role_sources
    ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;

-- Refresh timestamps for real changes, including automatic document unlinking.
-- Saving the same values again should not move a job to the top of the tracker.
CREATE OR REPLACE FUNCTION public.job_tune_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $touch$
BEGIN
    NEW.updated_at := statement_timestamp();
    RETURN NEW;
END;
$touch$;

-- Attach the same change detector to every table that tracks its last edit.
DO $timestamps$
DECLARE
    target text;
BEGIN
    FOREACH target IN ARRAY ARRAY[
        'users', 'site_settings', 'user_profiles', 'user_preferences', 'job_applications',
        'document_metadata', 'career_roles', 'career_facts', 'career_questions'
    ] LOOP
        EXECUTE format(
            'CREATE OR REPLACE TRIGGER job_tune_touch_updated_at BEFORE UPDATE ON public.%I
             FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
             EXECUTE FUNCTION public.job_tune_touch_updated_at()', target
        );
    END LOOP;
END;
$timestamps$;

-- Each id is already a primary key. Including the owner in the referenced
-- key also prevents creating links or cascading changes across accounts.
CREATE UNIQUE INDEX IF NOT EXISTS cv_documents_owner_id ON public.cv_documents (user_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS tailored_cvs_owner_id ON public.tailored_cvs (user_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS career_roles_owner_id ON public.career_roles (user_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS career_facts_owner_id ON public.career_facts (user_id, id);

-- Enforce ownership on future writes without requiring a scan or repair of
-- previously imported relationships. Passkey challenges can precede signup.
DO $owners$
DECLARE
    target text;
BEGIN
    FOREACH target IN ARRAY ARRAY[
        'sessions', 'webauthn_challenges', 'webauthn_credentials', 'user_profiles',
        'user_preferences', 'cv_documents', 'tailored_cvs', 'job_applications',
        'sent_document_emails', 'document_metadata', 'career_roles', 'career_facts',
        'career_questions', 'career_imports', 'career_role_sources', 'career_fact_sources'
    ] LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_constraint
            WHERE conrelid = to_regclass('public.' || target) AND conname = target || '_user_fk'
        ) THEN
            EXECUTE format(
                'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (user_id)
                 REFERENCES public.users (id) ON DELETE CASCADE NOT VALID',
                target, target || '_user_fk'
            );
        END IF;
    END LOOP;
END;
$owners$;

-- Retain tracked jobs and evidence when an optional source is permanently
-- removed. Clear only the document or answer id, never the owner's user_id.
-- NO ACTION protects a pack's original CV until the pack is removed. It
-- also lets an account deletion remove both records in the same statement.
DO $links$
DECLARE
    link record;
    deletion text;
BEGIN
    FOR link IN
        SELECT * FROM (VALUES
            ('job_applications', 'cv_document_id', 'cv_documents', 'SET NULL'),
            ('job_applications', 'tailored_cv_id', 'tailored_cvs', 'SET NULL'),
            ('tailored_cvs', 'source_cv_id', 'cv_documents', 'NO ACTION'),
            ('tailored_cvs', 'parent_tailored_cv_id', 'tailored_cvs', 'SET NULL'),
            ('sent_document_emails', 'tailored_cv_id', 'tailored_cvs', 'CASCADE'),
            ('career_facts', 'role_id', 'career_roles', 'CASCADE'),
            ('career_facts', 'source_cv_id', 'cv_documents', 'SET NULL'),
            ('career_questions', 'role_id', 'career_roles', 'CASCADE'),
            ('career_questions', 'answered_fact_id', 'career_facts', 'SET NULL'),
            ('career_role_sources', 'role_id', 'career_roles', 'CASCADE'),
            ('career_role_sources', 'source_cv_id', 'cv_documents', 'CASCADE'),
            ('career_fact_sources', 'fact_id', 'career_facts', 'CASCADE'),
            ('career_fact_sources', 'source_cv_id', 'cv_documents', 'CASCADE'),
            ('career_imports', 'source_cv_id', 'cv_documents', 'CASCADE')
        ) AS links(child, column_name, parent, on_delete)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_catalog.pg_constraint
            WHERE conrelid = to_regclass('public.' || link.child)
              AND conname = link.child || '_' || link.column_name || '_fk'
        ) THEN
            deletion := CASE WHEN link.on_delete = 'SET NULL'
                THEN format('SET NULL (%I)', link.column_name)
                ELSE link.on_delete END;
            EXECUTE format(
                'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (user_id, %I)
                 REFERENCES public.%I (user_id, id) ON DELETE %s NOT VALID',
                link.child, link.child || '_' || link.column_name || '_fk',
                link.column_name, link.parent, deletion
            );
        END IF;
    END LOOP;
END;
$links$;

-- Imported rows can have higher ids than the new identity sequences. The
-- ALTER TABLE locks above are held until commit. RESTART is transactional,
-- and the next value of a sequence that is already ahead is left untouched.
DO $identities$
DECLARE
    target text;
    highest bigint;
    available bigint;
BEGIN
    FOREACH target IN ARRAY ARRAY[
        'users', 'cv_documents', 'tailored_cvs', 'job_applications', 'sent_document_emails',
        'career_roles', 'career_facts', 'career_questions', 'career_imports', 'webauthn_challenges'
    ] LOOP
        EXECUTE format('SELECT max(id) FROM public.%I', target) INTO highest;
        EXECUTE format('SELECT last_value + is_called::int FROM %s',
            pg_get_serial_sequence('public.' || target, 'id')::regclass) INTO available;
        IF highest >= available THEN
            EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id RESTART WITH %s', target, highest + 1);
        END IF;
    END LOOP;
END;
$identities$;
