-- Store the advert on a saved role so users can return to tailor their CV later.
ALTER TABLE job_applications ADD COLUMN job_description MEDIUMTEXT NULL AFTER source_url;
