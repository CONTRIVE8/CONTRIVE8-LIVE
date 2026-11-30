# Secure file uploads

Four layers, each repeating the previous one where the sender cannot skip it.

| Layer | Where | What it does | Can the sender skip it? |
|---|---|---|---|
| 1 Browser gate | `src/lib/uploadPolicy.ts` | name, double extension, empty, size, extension, MIME, **real file signature** — friendly message before sending | Yes (only a convenience) |
| 2 Database guard | trigger `a_storage_upload_guard` on `storage.objects` (migration `20261124100000_secure_uploads.sql`) | name rules (path traversal, hidden files, control chars, double extension, blocked extension), extension allow-list per bucket, declared size / MIME when the storage API provides them, **hourly upload rate limit per person per bucket**, audit row for every upload and every delete of a sensitive object | **No** |
| 3 Server verifier | edge function `verify-upload` | reads the first 600 bytes of the stored object, checks the **real signature** against the bucket policy, size and name, ownership of the path, deletes the object if it fails, optional malware scan, audit row | No (see "Quarantine window") |
| 4 Storage RLS | existing per-bucket policies (unchanged) | who may read / write / delete which path | No |

## Policies per category (`public.upload_policies`, editable by admins)

| Bucket | Public? | Formats (extension ⇄ real signature) | Max |
|---|---|---|---|
| talent-resumes | **private** | pdf | 10 MB |
| mentor-application-docs | **private** | pdf, png, jpg/jpeg, webp, docx, pptx | 10 MB |
| mentor-resources | **private** | pdf, images, docx, pptx, xlsx, txt, md, csv, zip, mp4, mp3 | 20 MB |
| hackathon-documents | private | pdf | 10 MB |
| hackathon-banners | public (banners are shown to everyone) | png, jpg/jpeg, webp | 5 MB |
| learning-media | private (signed links) | pdf, images, gif, mp4, mov, webm, vtt | 50 MB |
| learning-thumbnails | public | png, jpg/jpeg, webp | 5 MB |
| avatars | public | png, jpg/jpeg, webp, gif | 5 MB |
| idea-documents | private | pdf, doc(x), ppt(x), xls(x), txt, md, csv, images | 25 MB |
| attachments / posts / shorts / mentor-stories / startup-logos | as before | their own validators; the guard adds name rules + rate limit | — |

The formats are exactly the ones each bucket accepted before; nothing that worked was removed. SVG, HTML, scripts, executables, macro-enabled Office files and archives other than where listed are refused everywhere.

Change a limit without deploying code:
```sql
update public.upload_policies set max_bytes = 15*1024*1024, uploads_per_hour = 20 where bucket_id = 'talent-resumes';
```
(The verify function and the database guard read this table; the browser gate uses the built-in defaults, so keep both in step for friendlier messages. Bucket-level `file_size_limit` / `allowed_mime_types` in Supabase still apply as well.)

## What each attack does now

| Attempt | Result |
|---|---|
| `.exe` / `.html` renamed `resume.pdf` | browser gate refuses; if sent directly, `verify-upload` deletes it (signature) |
| PNG sent as `.pdf` with MIME `application/pdf` | refused (signature ≠ extension ≠ MIME) |
| `invoice.php.pdf`, `cv.exe.pdf` | database guard raises `upload_rejected:double_extension` |
| `../other-user/resume.pdf`, `%2e%2e`, `.htaccess`, `\`, NUL | database guard raises `upload_rejected:path_traversal / bad_characters` |
| 0-byte file, file over the limit | refused in all layers |
| uploading into another person's folder | storage RLS (unchanged) + `verify-upload` returns `not_yours` |
| reading another person's private document | storage RLS; resumes/mentor docs are private buckets, access only via short signed links |
| 100s of uploads in an hour | `upload_rejected:rate_limited` (per person, per bucket) |

## Randomised names, overwrite, deletion
* Names are random: `…/<uuid>-<safe name>` (mentor docs), `<uid>/<content id>/<uuid>.<ext>` (learning), random ids for hackathon files. Uploads use `upsert:false` so nothing is overwritten. The one fixed path is `talent-resumes/<uid>/resume.pdf` (one resume per person, replaced on purpose; only the owner's folder is writable).
* Deleting evidence of a submitted mentor application stays blocked by the existing bucket policy.

## Signed links and downloads
Signed links are created per click and expire in 60 s (resume), 120 s (mentor documents / resources), 300 s (hackathon / idea documents). **Learning media links last 1 h** because lessons play videos for a long time — this is a deliberate usability trade-off; lower it in `useLearning.ts` if you prefer. Every sensitive download is recorded (`upload_audit_log('download', …)`); the person is always the signed-in caller.

## Audit log
`public.upload_audit` (admins read; nobody writes directly). Actions: upload, download, delete, reject, verified, quarantined, scan_clean, scan_infected, scan_skipped.
```sql
select at, user_id, bucket_id, action, reason from public.upload_audit order by at desc limit 100;
```
Known gap: a refusal raised by the database guard rolls back its own transaction, so the guard cannot log the refusal itself. Refusals found by `verify-upload` and by the browser (`upload_audit_log('reject', …)`) are logged.

## Quarantine window (honest limit)
The object exists between "upload finished" and "verify-upload finished" (about a second). The app only stores the path in its own tables **after** verification passes, so the file is never linked or shown during that window, but the object is technically present. A true quarantine bucket (upload to `incoming/`, move on success) is the stricter design; it needs a storage move and per-bucket policies and is **not** implemented.

## Malware scanning (design — needs your infrastructure)
Set on the `verify-upload` function:
* `MALWARE_SCAN_URL` — an HTTPS endpoint you operate (for example a small service in front of ClamAV, or a vendor API wrapper). The function POSTs the raw bytes with `Content-Type: application/octet-stream`, header `X-File-Name` and optional `Authorization: Bearer $MALWARE_SCAN_TOKEN`. It must answer `200 {"infected": true|false}`.
* `MALWARE_SCAN_TOKEN` — optional bearer token.
* `MALWARE_SCAN_REQUIRED=true` — for sensitive buckets, an unreachable scanner deletes the upload (fail closed). Otherwise the scan is skipped and recorded as `scan_skipped`.
Files over 25 MB are not sent to the scanner. **Until `MALWARE_SCAN_URL` is set, no malware scan happens** (only signature and policy checks).

## Deploy
```powershell
cd C:\Users\hp\Downloads\CONTRIVER-LIVE
supabase functions deploy verify-upload
```
Then set Vercel env `VITE_UPLOAD_VERIFY_STRICT=true` once the function is live (before that, an unreachable verifier is tolerated so existing uploads keep working).

If the SQL editor refuses to create triggers on `storage.objects` it prints a WARNING; run the two `CREATE TRIGGER` statements at the end of section 5 of the migration from a role that owns the table (Supabase support can do this).
