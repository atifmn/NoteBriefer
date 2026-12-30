AI-Powered note summarizer which helps shorten reading/learning time by displaying the most important topics from the given notes

Supports `.txt`, `.md`, `.pdf`, and Word `.docx` notes, with streaming summaries. Upload one file at a time. PDFs need selectable text, since scanned pages require OCR. The browser extracts the text before sending it for summarization.


### Run locally

1. Run `npm ci` and copy `.env.example` to `.env`.
2. Set `GEMINI_API_KEY` and `HISTORY_DB_PASSWORD`. The latter is the password of the limited `notebriefer_writer` login, never the project owner password. Generation pauses if the usage check is unavailable.
3. Run `node server.js` and open [localhost:3000](http://localhost:3000). Configure the same environment variables on Render.

### Private history

Express verifies the Supabase session, streams Gemini's output and inserts one row after completion. Only the filename, extracted text and finished summary are stored with the user ID, entry ID and timestamp. No original file is uploaded to storage. The browser uses Supabase row-level security to list, open and delete the signed-in user's entries. There is no editing or regeneration from history.

The existing project already has the schema. For a separate Supabase project, run `supabase/history.sql`, `supabase/rate_limits.sql` and `supabase/usage_status.sql` in order once as the database owner. Set a strong login password for `notebriefer_writer` (e.g. with psql's `\password notebriefer_writer`), and configure Google Auth and allowed redirect URLs. Update the Supabase URL and publishable key in `app.js` and `server.js`, and the transaction pooler host, project reference and trusted CA in `server.js` for that project. Never commit database credentials.


### Usage limits

Each verified account gets five attempts in a rolling 24 hours, at least 30 seconds apart. Each attempt becomes available again 24 hours after it started. A database reservation happens after authentication and input validation, immediately before calling Gemini. Failed or cancelled generations count once reserved. Invalid requests, blocked attempts and viewing history do not count.

The database stores up to five timestamps per user, independently of saved summaries. Requests for the same account are serialized across server instances. When blocked, the server sends HTTP 429 with `Retry-After` in seconds. Gemini's separate project-wide quota can still run out.

The signed-in page reads `GET /api/usage` on sign-in, page load, return to a browser tab, summary responses and each refill. The countdown runs locally. These lookups never reserve attempts. Keep the limit and cooldown in both SQL functions in sync if you change the policy.
