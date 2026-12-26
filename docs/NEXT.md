# Left to do

Work for 1.5.0 is on the branch `wip/1.5.0`. `main` is still 1.4.0, and the live update feed (`/update/windows.json`, `/update/android.json`) still offers 1.4.0.

## Built on wip/1.5.0, not released
- **Later is remembered per version:** on open, a version put off with Later isn't offered again. Check for updates still shows it, and a newer version clears the memory. Tested on Windows (`test/updater.mjs`).
- **A dropped download retries once by itself**, on Windows and Android, before showing "didn't finish". A wrong size or checksum is never retried. Tested on Windows (`test/update.mjs`). The Android version is written but has not been compiled yet.
- **Tests no longer fetch the live update files:** on Windows the shell now reads the update file, and in test mode it uses `QUIRE_UPDATE_FEED` (a local address) or nothing. `QUIRE_LIVE_UPDATE=1` allows a live check.
- **Optional Windows signing:** documented in README under Build. electron-builder signs when `CSC_LINK` is set, or with a certificate thumbprint or Azure Trusted Signing, and skips signing when none is set. This machine has no code-signing certificate and no signtool, so nothing has been signed yet.

## Tests not run yet on wip/1.5.0
- `npm run android` (the Java retry change has not been compiled).
- `node test/app.mjs`, `test/new.mjs` and `sh test/run.sh` after the change that moved the update-file fetch into the Windows shell.
- `test/android.mjs`. The Android app still reads the live update file when it opens, because a release APK has no test mode.

## To finish 1.5.0
1. Run the tests above and fix anything that fails.
2. Bump to 1.5.0 in `package.json`, `web/package.json` and `android/app/build.gradle` (versionCode 7). Keep the same debug signing key.
3. Run `npm run windows` and `npm run android`, then create the GitHub release `v1.5.0` with `Quire-Setup-1.5.0.exe` and `Quire.apk`.
4. Run `node scripts/update-json.mjs "What's new"`, push, and check that both live JSON files say 1.5.0.

## Android end-to-end, never done
On a free emulator, not a real phone, with 1.4.0 installed: open it, confirm it offers 1.5.0, tap Download, and check that the file comes through GitHub's redirect, the checksum matches and the system installer opens. Also try a bad checksum (for example with a pretend feed). The Windows download through GitHub's redirect was checked with 1.4.0.

## Code signing: options and rough costs
- **Azure Trusted Signing** (now called Artifact Signing): about 10 USD a month. Microsoft checks your identity and gives you a certificate that builds SmartScreen reputation quickly. Fits electron-builder's `azureSignOptions`. Check whether individuals in India can sign up, because eligibility has been limited by country.
- **OV code-signing certificate** (Sectigo, SSL.com, Certum and others): roughly 200 to 500 USD a year. The key must live on a hardware token or a cloud HSM. SmartScreen warnings fade only as downloads build reputation.
- **Certum open-source certificate:** cheapest, at roughly 50 to 100 USD in the first year with a card reader. Quire's repo is public under AGPL, so it may qualify.
- **EV certificate:** about 300 to 600 USD a year. It no longer skips SmartScreen reputation, so it is not worth the extra cost here.
- **Later:** electron-updater with differential updates, once the installer is signed.
