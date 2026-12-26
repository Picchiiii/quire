# Quire on the web

The website at `/`, shared PDFs at `/p/<link>`, and the owner's desk at `/desk`. Next.js on Vercel, with one private Blob store and no database.

## Set up
1. Import the GitHub repo into Vercel, set the project's Root Directory to `web`, and connect a **private** Blob store, which adds `BLOB_READ_WRITE_TOKEN`.
2. Add `ADMIN_PASSWORD` and `SESSION_SECRET` (see `.env.example`).
3. Push to `main`. Vercel builds and publishes every push; other branches get a preview address.
4. If the address isn't `quire-pdf.vercel.app`, change it in `../src/share.ts`, `../vite.config.ts` and `app/page.jsx`, then rebuild the apps.

**Change the password:** update `ADMIN_PASSWORD` in Vercel, then redeploy from its dashboard. Every signed-in device is signed out.

**Run it here:** set the two variables, then `npm run dev`. Without a Blob token, files are kept in `.data`.

## How it works
- Each link is one JSON file, `link/<id>.json`, holding settings, views, comments and returned copies. Saves only go through if nobody else saved first, otherwise they retry, so view limits hold and comments aren't lost.
- PDFs upload straight to storage with a pass for one path. They are only read back through `/api`, which checks the link's settings every time.
- Link passwords are stored as scrypt hashes. After 8 wrong tries an address waits 15 minutes.
- `public/update/` holds what the apps check for updates: `windows.json` and `android.json`, which point at the files on the GitHub release. They are served fresh every time and kept out of search. See "Updates" in the main README.
- A visit lasts 12 hours. Changing a link's password, or turning on names, ends all visits.

## Free plan limits
Vercel's Hobby plan includes 1 GB of Blob storage, 10 GB of transfer, 10,000 reads and 2,000 writes a month, **shared by every project on the account**. Going over can block Blob storage for up to 30 days. Each new view, comment or returned copy is at least one write. See [Vercel's Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing).
