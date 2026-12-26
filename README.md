# Quire

All your PDF work on one desk. A free PDF app for Windows and Android with 50 tools that run on your own device, and share links you control.

**[quire-pdf.vercel.app](https://quire-pdf.vercel.app)**

![Quire on Windows, with two PDFs open on the mat](web/public/shots/desk-home.webp)

| Read and take notes | Share with a link |
| --- | --- |
| ![Highlights and notes beside a page](web/public/shots/desk-read.webp) | ![A shared PDF in the browser, with comments](web/public/shots/shared-desk.webp) |

## Install
Get both files from the [latest release](../../releases/latest).

- **Windows:** run `Quire-Setup-1.4.0.exe`. It isn't code-signed, so SmartScreen may ask: More info, then Run anyway.
- **Android 8 or later:** open `Quire.apk` on the phone, or run `adb install -r Quire.apk` with USB debugging on.

## Updates
From 1.4.0, Quire checks `quire-pdf.vercel.app/update/<windows|android>.json` when it opens. If a newer version is out it says so, with what's new, and offers Download or Later. Download fetches the installer, checks its SHA-256 against the published one and only then opens it: on Android the phone asks you to tap Install, on Windows the setup starts and Quire closes. A failed check or a damaged download never gets in the way. Settings (the gear) has Check for updates and an Automatic updates switch, on unless you turn it off.

**Publishing a release:** bump the version in `package.json`, `web/package.json` and `android/app/build.gradle` (versionCode too), run `npm run windows` and `npm run android`, and create the GitHub release `v<version>` with `Quire-Setup-<version>.exe` and `Quire.apk`. Then run `node scripts/update-json.mjs "What's new"`: it downloads both files from the release, checks them against the local builds and writes `web/public/update/windows.json` and `android.json` with their size and SHA-256. Push to `main` and every copy from 1.4.0 on is offered the new version. The files themselves stay on the release, not in the website.

## What it does
- **Scan:** point the phone at paper and Quire finds the page, takes the picture when it holds still, straightens it and clears shadows. On the laptop, drop in photos (or use the webcam) for the same result. Five looks, ID cards at real size, PDF or JPG, searchable text.
- **Save time:** workflows (a saved chain of tools), whole-folder runs on Windows, share links, and sending files between phone and laptop over your own Wi-Fi.
- **Arrange pages:** merge, split, organise, extract, remove, rotate, crop, pages per sheet, booklet, page size.
- **Write and sign:** edit text and images, draw, sign, fill in and create forms, watermark, page numbers, headers, certificate signatures.
- **Read and study:** highlights, notes with a Word summary, reading aloud, bookmarks, compare.
- **Shrink and fix:** compress, OCR in ten languages, repair, greyscale, flatten, PDF/A-2b.
- **Convert:** Word, PowerPoint, Excel, images, web pages, Markdown and EPUB into PDF; PDF into Word, Excel, PowerPoint, images and text.
- **Protect:** AES-256 passwords, true redaction, hidden-data removal.

## Share links
Sharing is the only tool that uploads a document, and only the one you pick. The PDF goes to your own private Vercel storage and gets a link like `/p/k3m...`.

- **Limits you choose:** password, end date, view limit, view only, and the viewer's name printed on every page. Each one is off, or unlimited, until you set it.
- **Viewers can:** comment, copy text, sign and send back, fill in a form and send back.
- **You can:** see views, comments and returned copies, export form answers, replace the file behind the same link, or turn it off. Do it in the app or at `/desk`.
- **View only has limits:** it hides saving and printing. It can't stop screenshots, and someone technical could still capture the file.

Only the owner password can create links. [web/README.md](web/README.md) covers setup, storage limits and changing the password.

## What Quire remembers
Kept on the device only: recent files (Clear on the start screen removes them), workflows, drawn signatures, tool settings, the Automatic updates choice and unsaved notes. On Windows, recent files are only remembered by location. Android doesn't give apps a lasting location, so Quire keeps private copies of up to 12 files there. Certificates and passwords are never stored. After you sign in to sharing, the app keeps a pass for 180 days, not the password.

## The Wi-Fi link
The laptop serves one random address while the link screen is open. Files are encrypted with a key that is only in the QR code, so others on the network can't read them. The phone's browser gets its page over plain http, though, so use your own Wi-Fi or hotspot and not a public network.

## What happens to quality
- Merging, splitting, reordering, rotating, cropping, numbering, watermarking, signing and locking edit the PDF's structure. Text stays text and photos keep their original bytes.
- Only these lower quality, and only when chosen: Compress (Balanced, Smallest, Fit a size limit), PDF to images as JPG, and Portfolio images.
- Images to PDF stores JPGs exactly as they are.
- Scans keep the photo's resolution, up to 5,000 pixels on the long side, and are saved once as a high-quality JPG. The Original look with Whole photo keeps the photo's own bytes.

## Build
Needs Node 24, JDK 17 and Android SDK 36.

    npm install
    npm run windows     # release\Quire-Setup-*.exe
    npm run android     # android\app\build\outputs\apk\release\app-release.apk

**Signing the Windows app (optional).** Without a certificate the build is unsigned and SmartScreen warns. electron-builder signs both `Quire.exe` and the Setup exe by itself when one of these is set, and skips signing when none is:
- A `.pfx` file: set `CSC_LINK` to its path and `CSC_KEY_PASSWORD` to its password, then `npm run windows`.
- A certificate in the Windows store (for example on a USB token): `npm run build && npx electron-builder --win -c.win.signtoolOptions.certificateSha1=<thumbprint>`.
- Azure Trusted Signing: set `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` and `AZURE_CLIENT_SECRET`, then add `-c.win.azureSignOptions.endpoint=<endpoint> -c.win.azureSignOptions.codeSigningAccountName=<account> -c.win.azureSignOptions.certificateProfileName=<profile> -c.win.azureSignOptions.publisherName=<name>`.

Check the result with `signtool verify /pa /v release\Quire-Setup-<version>.exe`. Keep certificates and passwords out of the repo.

## Layout
- `src/engine/core.ts`: every PDF operation, running MuPDF in a worker
- `src/engine/extra.ts`: bookmarks, notes, forms, signature fields and PDF/A
- `src/sign.ts`, `src/wire.ts`: certificates; link encryption
- `src/flow.ts`, `src/shelf.ts`: workflows; what is remembered on the device
- `src/update.ts`, `src/ui/Update.tsx`, `electron/update.cjs`: the update check, Settings, and the checked download
- `src/scan/`: finding the page, straightening it and the scan looks, in their own worker
- `src/convert.ts`: Office, text, image and OCR conversions
- `src/tools.ts`: the tool list. Add a tool here and it appears in both apps
- `src/ui/`: work surfaces such as the page grid, editor and scanner
- `electron/`: Windows shell and the Microsoft Office bridge
- `src/share.ts`, `web/`: share links; the website and sharing service (Next.js)
- `android/`: Android shell (one Java activity)
- `test/`: `sh test/run.sh <folder>` checks the engine; `node test/app.mjs <fixtures> <output>` drives the Windows app, `test/new.mjs` the 1.1 features, `test/langs.mjs` the OCR languages. `test/android.mjs` drives an emulator and refuses real phones. `test/update.mjs` checks version order, reading the update file and the download checksum, and `test/updater.mjs` drives the Windows update flow with a pretend site and installer. In test mode the Windows app never asks the live site for updates; set `QUIRE_LIVE_UPDATE=1` to let it. `test/share.mjs` checks sharing and `test/site.mjs` checks the website at 14 screen sizes. For the scanner: `test/scenes.py` makes photos with known corners, `test/find.mjs` scores the page finder on them, `test/flat.mjs` checks proportions and looks, `test/scan.mjs` drives the Windows app with a pretend camera, and `test/droid-scan.mjs` an emulator. Set `VERAPDF` to a veraPDF launcher to validate PDF/A

## Made by
Priyansh Singh, civil engineering student and developer. [Portfolio](https://picchiii-portfolio.vercel.app)

## Licence
[AGPL-3.0](LICENSE). MuPDF is AGPL-3.0, so Quire is too. The source code for every release is here: [github.com/Picchiiii/quire](https://github.com/Picchiiii/quire). Using it yourself is free. If you give the app to others, give them the source as well; a closed-source release needs a commercial MuPDF licence from Artifex.
