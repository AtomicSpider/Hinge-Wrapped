# Hinge Wrapped

A minimal, privacy-first web app that turns an official Hinge data export into a Spotify Wrapped-style story recap. Everything runs locally in your browser—no backend, no LLM, and no personal data ever leaves your device.

## Highlights

- **100% client-side processing** — Uses `JSZip` and `PapaParse` to parse exports directly in memory.
- **Selective ZIP extraction** — Reads only the lightweight `.csv` log files it needs. Photos, videos, voice notes, and `app_http_requests.csv` are skipped completely.
- **Zero personal data storage** — Parsed export data is never uploaded, persisted to disk, or saved to `localStorage`. Clicking `✕` wipes the active recap and destroys all charts from memory.
- **Deterministic & fast** — No LLM calls, zero hallucinations, and instant rule-based archetypes and charts.
- **Anonymous usage stats page** — Built-in `stats.html` page tracks aggregate counters only (page views, recaps created, upload mode, demo previews, copies) with pluggable Supabase or CounterAPI support.

## Privacy & File Handling

When you drop a Hinge `.zip` archive or unzipped folder, the app only reads these CSV files:

| Read in memory | Skipped completely |
| --- | --- |
| `user.csv` | All photos (`.jpg`, `.jpeg`, `.png`, `.webp`) |
| `match_likes.csv`, `match_skips.csv`, `match_roses.csv`, `match_blocks.csv` | All videos (`.mp4`, `.mov`) |
| `chat_message.csv`, `chat_voice_note.csv` | All audio voice notes (`.aac`, `.m4a`) |
| `profile_prompt_answers.csv`, `user_media.csv`, `selfie_verification_record.csv` | `app_http_requests.csv` and other logs |
| `store_subscription_purchases.csv`, `store_a_la_carte_purchases.csv`, `user_history.csv` | Any unrelated archive files |

## Project Structure

```text
hinge-wrapped/
├── index.html      # Landing / upload view + Wrapped story shell
├── stats.html      # Anonymous aggregate usage statistics page
├── styles.css      # Responsive Wrapped gradients, grain overlay, and story layout
├── app.js          # Selective ZIP/folder reader, analytics engine, charts, story player
├── metrics.js      # Zero-PII aggregate counter adapter (Local / Supabase / CounterAPI)
├── .gitignore      # Blocks accidental commits of .zip, .csv, or media exports
└── README.md       # Project documentation and deployment guide
```

## How to Use

1. In the Hinge app, go to **Settings → Download My Data** and request your export.
2. Open Hinge Wrapped and drop the downloaded `.zip` file (or choose the unzipped folder).
3. Click through your story cards, toggle **All-Time vs. Latest Year** openers, and copy your summary.
4. Click **✕** in the top-right corner at any time to clear the session from memory.

## Usage Analytics Setup (Optional)

GitHub Pages is static hosting, so it cannot persist data on its own. Out of the box, `metrics.js` runs in **`local`** mode (counters stored only in the current browser for testing `stats.html`).

To share global anonymous counts across all visitors, pick one free provider and edit the `CONFIG` block at the top of `metrics.js`:

### Option A: Supabase (Recommended — free Postgres tier)

1. Create a free project at [supabase.com](https://supabase.com).
2. Run this SQL in the Supabase **SQL Editor**:

```sql
create table if not exists usage_metrics (
  key text primary key,
  count bigint not null default 0
);

insert into usage_metrics (key, count) values
  ('page_views', 0),
  ('wraps_created', 0),
  ('zip_uploads', 0),
  ('folder_uploads', 0),
  ('demo_views', 0),
  ('summaries_copied', 0)
on conflict (key) do nothing;

alter table usage_metrics enable row level security;

create policy "Public read usage metrics"
  on usage_metrics for select
  using (true);

create or replace function increment_metric(metric_key text)
returns void
language sql
security definer
as $$
  update usage_metrics
  set count = count + 1
  where key = metric_key;
$$;

grant execute on function increment_metric(text) to anon;
```

3. Copy your **Project URL** and **anon public key** from **Settings → API** into `metrics.js`:

```js
provider: 'supabase',
supabaseUrl: 'https://<your-project>.supabase.co',
supabaseAnonKey: '<your-anon-key>'
```

### Option B: CounterAPI (Zero signup)

Set `provider: 'counterapi'` and pick a unique `counterNamespace` string in `metrics.js`.

## Local Development

No build step or package manager required:

```bash
cd hinge-wrapped
python3 -m http.server 8000
```

Then open `http://localhost:8000` (and `http://localhost:8000/stats.html` for the stats page).

## Deploy to GitHub Pages

```bash
cd hinge-wrapped
git init
git add .
git commit -m "Initial commit: Hinge Wrapped"
git branch -M main
git remote add origin https://github.com/<your-username>/hinge-wrapped.git
git push -u origin main
```

In your GitHub repository, navigate to **Settings → Pages → Build and deployment**, set **Source** to **Deploy from a branch**, pick `main` / `(root)`, and save. Your app will be live at:

```text
https://<your-username>.github.io/hinge-wrapped/
```

## Disclaimer

This is an unofficial, independent fan project and is not affiliated with, endorsed by, or connected to Hinge or Match Group.
