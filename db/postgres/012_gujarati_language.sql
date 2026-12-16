-- =============================================================================================
-- AIVEERA · 012 · Gujarati interface language
-- =============================================================================================
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_locale_check;
ALTER TABLE users ADD CONSTRAINT users_locale_check CHECK (locale IS NULL OR locale IN ('en', 'es', 'fr', 'hi', 'gu'));
