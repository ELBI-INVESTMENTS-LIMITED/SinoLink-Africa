# Mobile release (Android)

One codebase, two apps: **SinoLink** (buyers, flavour `buyer`, id `africa.sinolink.buyer`) and **SinoLink Partner**
(providers, flavour `partner`, id `africa.sinolink.partner`). Each has its own store listing. An account signs in only
to its own app: the other app signs it straight back out and says where to go (`lib/core/auth/flavor.dart`).

> **Status.** The Android project, flavours, hardened manifest and signing configuration are in place. Debug and
> release **APKs of both flavours have been built** and their manifests inspected (see the MASVS checklist). A signed
> `.aab` has not been produced yet because no upload key exists; do that on the first release candidate.

## Build requirements

- **JDK 17** for Gradle. The project uses Android Gradle Plugin 8.11 with Gradle 8.14, which do not run on Java 25. If
  Flutter picks up a newer Java, either run `flutter config --jdk-dir=<JDK 17 path>` or, for one command, set
  `GRADLE_OPTS=-Dorg.gradle.java.home="<JDK 17 path>"`.
- **Android Gradle Plugin 8.x, not 9.** `file_picker` leaves Kotlin compilation to AGP 9's built-in Kotlin, which
  Flutter's template switches off, so on AGP 9 its classes were never compiled and the build failed. Move to AGP 9 only
  when every plugin supports it.
- The first build downloads Gradle, the Android SDK platform and the NDK (several GB, 10 to 40 minutes on a slow link).
  Cache `~/.gradle` and the SDK in CI.

## One-time set-up

1. **Upload key.** Create it once and keep it safe; losing it means a support request to Google.
   ```bash
   keytool -genkeypair -v -keystore upload-keystore.jks -storetype JKS -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```
   Store the keystore and its passwords in the team's password manager and in the CI secret store. **Never commit
   them.** Enrol both apps in **Play App Signing** so Google holds the real app-signing key and the upload key can be
   replaced if it leaks.
2. On the build machine or CI job, create `mobile/android/key.properties` from `key.properties.example`.
   Without that file a release build comes out **unsigned** on purpose: it will not install and Play will refuse it. The
   debug key is never used for releases.
3. Two Play Console apps, with the data-safety form filled in (the app collects account details, KYC documents and
   location of delivery, shares nothing for advertising) and a privacy policy URL.

## Building

```bash
cd mobile
flutter pub get && flutter gen-l10n
flutter test && flutter analyze

# The version in pubspec.yaml (name+code) must go up for every upload: 1.2.0+15 is name 1.2.0, code 15.
flutter build appbundle --release --flavor buyer   --dart-define=API_BASE_URL=https://api.sinolink.example/api/v1 \
  --obfuscate --split-debug-info=build/symbols/buyer
flutter build appbundle --release --flavor partner --dart-define=API_BASE_URL=https://api.sinolink.example/api/v1 \
  --obfuscate --split-debug-info=build/symbols/partner
```

- `API_BASE_URL` **must be https**. A release build refuses to start with anything else (`requireSecureBaseUrl`).
- Keep `build/symbols/<flavour>` for every release (upload them to Play or your crash tool): without them stack traces
  from an obfuscated build cannot be read.
- Output: `build/app/outputs/bundle/<flavour>Release/app-<flavour>-release.aab`.
- Staging builds use the staging URL and the same flavours; keep a clear version-name suffix (for example `-rc1`).

## Before every release (10 minutes)

Run the checks at the end of `docs/security/masvs-l1-checklist.md` on the **signed** bundle:

- `allowBackup` is false, cleartext is off, only the INTERNET permission is requested, nothing is debuggable.
- A release build pointed at `http://` fails at start-up.
- The KYC screen and an order screen show blank in the recent-apps view and screenshots.
- A buyer account cannot sign in to the Partner app, and a provider cannot sign in to the buyer app.
- Sign in, request, quotation, payment screen and chat work against staging.

## Rolling out

1. Upload the `.aab` to the **internal testing** track and install from the Play link on two real devices (one low-end).
2. Promote to **closed testing**, then **production with a staged roll-out**: 5%, 20%, 50%, 100%, a day apart, watching
   crash-free sessions and the API error rate (`docs/runbooks/operations.md`).
3. To stop a bad release: halt the roll-out in the Play Console and ship the previous code as a new, higher version.
   Play cannot downgrade a user; the server stays backward compatible with the previous app version for this reason, and
   the `X-App-Version` header lets the API refuse versions that are too old.

## Not done yet

- Push notifications to a phone that is not running the app: the owner decided against Firebase and to keep everything in
  Postgres, so there is no push provider. Users get the in-app notification list (refreshed while the app is open) and
  email. Real background alerts would need a push provider and are an open decision.
- Fonts and icons per flavour (both use the default launcher icon for now).
- A signed bundle and the on-device checks (screenshot blocking, picking files on a low-end phone without the removed storage permissions).
- iOS: out of scope for Phase 1.
