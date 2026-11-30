-- Dark is the default look. New settings rows start dark; nothing already saved as "light" or "dark" is touched.
-- A saved "system" (follow the device) is read as dark, because the app no longer follows the operating system.
-- Safe to run more than once.
ALTER TABLE public.appearance_settings ALTER COLUMN theme SET DEFAULT 'dark';
UPDATE public.appearance_settings SET theme = 'dark' WHERE theme = 'system';
