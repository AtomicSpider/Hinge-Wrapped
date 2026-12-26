# Hinge Wrapped 🌹

A minimal, funny, Spotify Wrapped-style recap for your Hinge data export.

- **100% client-side:** Everything runs inside your browser. Your data never leaves your device.
- **Zero storage:** No cookies, no `localStorage`, no database, no analytics. Clicking **✕** clears all stats from memory immediately.
- **Selective zip reading:** Only the lightweight `.csv` log files are read from your `.zip` archive. Photos, videos, voice notes, and server HTTP logs are skipped completely.
- **No LLM / no backend:** Fast, deterministic parsing with rule-based archetypes and charts.

## How to Use

1. Request your data from Hinge (*Settings → Download My Data*).
2. Open this app and drop the `.zip` file (or pick the unzipped folder).
3. Click through your Wrapped cards, toggle **All-Time vs. Latest Year** openers, and copy your summary.

## Deploy to GitHub Pages (Free, 2 Minutes)

```bash
cd hinge-wrapped
git init
git add .
git commit -m "Initial commit: Hinge Wrapped"
git branch -M main
git remote add origin https://github.com/<your-username>/hinge-wrapped.git
git push -u origin main
```

Then on GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `(root)` → Save.**

Your live link will be `https://<your-username>.github.io/hinge-wrapped/`.

## Local Development

No build step needed — just open `index.html` or run:

```bash
python3 -m http.server 8000
```
