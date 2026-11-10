# Mobile security checklist (OWASP MASVS v2, Level 1)

Status of the Android apps against MASVS L1. "Done" means it is in the code and checked; "Open" means it still has to
happen. The `android/` project exists with two flavours (Buyer and Partner), a hardened manifest and release signing
configuration. On 2026-10-25 the debug and release builds of both flavours were built and **their merged manifests and
network configuration were inspected with `aapt2`**; those results are marked "verified on the built app" below.
What could not be checked without a device (screenshot blocking) or a signing key (a signed bundle) is marked as such.
Re-run the verification steps at the end on each release candidate and before the penetration test.

## MASVS-STORAGE

| Control | Status | Evidence / task |
|---|---|---|
| Sensitive data is not stored in plain text | Done | Access and refresh tokens live in `flutter_secure_storage` (Android Keystore backed): `mobile/lib/core/api/token_store.dart`. Nothing else secret is persisted; the delivery code is derived on the server and fetched on demand |
| Sensitive data is not written to logs | Done | No `print` / `debugPrint` in `mobile/lib`. API errors surface as codes, never bodies |
| Sensitive data is not shared with other apps (clipboard) | Done | The delivery code has no copy button (`order_detail_screen.dart`) |
| Sensitive data is excluded from backups | Done, verified on the built app (release and debug) | `allowBackup="false"`, `fullBackupContent` and `dataExtractionRules` exclude everything: `android/app/src/main/AndroidManifest.xml`, `res/xml/backup_rules.xml`, `res/xml/data_extraction_rules.xml` |
| Sensitive data is hidden from screenshots and the recents list | Configured, **needs a device check** | `FLAG_SECURE` through `MainActivity.kt` and `lib/core/secure_screen.dart`; applied to the KYC screen and the order screen (address, delivery code). Behaviour of the wrapper is unit-tested (`test/secure_screen_test.dart`); the native flag needs a device check |
| Files picked for upload are not kept | Done | Documents are read into memory, uploaded to storage with a presigned policy and not written to app storage. Receipts are written to the app's temporary folder, which the OS may clear |

## MASVS-CRYPTO

| Control | Status | Evidence |
|---|---|---|
| No hard-coded keys or secrets | Done | The repository is scanned for secrets on every pull request (gitleaks). The app embeds no keys; it holds only the API URL |
| Standard, current cryptography only | Done | No custom crypto in the app. Passwords and codes are handled by the server (argon2id) |

## MASVS-AUTH

| Control | Status | Evidence |
|---|---|---|
| Accounts only reach their own app | Done | Buyer and Partner flavours refuse the other side's accounts and end the session they just opened (`lib/core/auth/flavor.dart`, `test/flavor_test.dart`) |
| Authentication is enforced by the server | Done | Every route is deny-by-default behind a signed token and a live session check; role-by-endpoint test: `backend/src/auth/rbac-matrix.spec.ts`. The app uses the role only to choose screens (`role.dart`) |
| Sessions can be ended | Done | Sign-out revokes the session; refresh tokens rotate with reuse detection; suspended accounts stop working on the next call |
| Brute force is limited | Done | Lockout after repeated failures (`LOGIN_MAX_FAILURES`), per-client rate limit |
| Per-user data is not kept across accounts | Done | Per-user providers restart on every sign-in or sign-out (`AuthState.epoch`) |
| Local biometric re-authentication for sensitive actions | Not required at L1 | Consider for payments and payout details later |

## MASVS-NETWORK

| Control | Status | Evidence |
|---|---|---|
| All traffic uses TLS | Done, verified on the built app | `requireSecureBaseUrl` makes a release build refuse a non-https `API_BASE_URL` at start-up (`api_client.dart`, `test/secure_url_test.dart`). The built release app has `usesCleartextTraffic=false` and a network security config with `cleartextTrafficPermitted=false` and no domain exceptions; the emulator exception (10.0.2.2, localhost) is present in the debug build only. The release build also contains no trace of the development URL |
| The app does not trust user-installed or bad certificates | Done | No custom `badCertificateCallback` or trust overrides; the platform defaults apply |
| Certificate pinning | Not required at L1 (L2) | Decide with the client; if added, pin two keys and plan rotation |
| The upload host never receives our token | Done | Presigned uploads use a separate HTTP client with no auth header (`presigned_upload.dart`) |

## MASVS-PLATFORM

| Control | Status | Evidence / task |
|---|---|---|
| Minimal permissions | Done, verified on the built app | The merged manifest asked for `READ_EXTERNAL_STORAGE` and `READ_MEDIA_IMAGES/VIDEO/AUDIO` because `file_picker` declares them. They are removed in `AndroidManifest.xml` (`tools:node="remove"`); the system picker needs none. The built app requests `INTERNET` and, for Firebase push, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` (asked of the user on Android 13+), `WAKE_LOCK` and `com.google.android.c2dm.permission.RECEIVE`, plus AndroidX's own signature-level receiver permission. `ops/check-apk.sh` fails on anything else |
| No exported components without need | Done, verified on the built app | Four exported components: the launcher activity; AndroidX's `ProfileInstallReceiver`, which only the system shell can trigger (protected by the `DUMP` permission); and Firebase Messaging's two receivers, each protected by `com.google.android.c2dm.permission.SEND`, which only Google Play services holds. `ops/check-apk.sh` checks that every exported component but the launcher is permission-protected. All providers are not exported |
| Deep links validated | Done (none) | The app registers no deep links yet. Add validation with them |
| WebViews are safe | Done (none) | The app has no WebView. Payment checkout opens in the system browser (`url_launcher`, external application) |
| UI does not leak data through overlays | **Open** | Covered by the `FLAG_SECURE` task above |

## MASVS-CODE

| Control | Status | Evidence / task |
|---|---|---|
| Dependencies are tracked and updated | Done | Dependabot, `npm audit` and image scanning in CI. Add `flutter pub outdated` review to the release checklist |
| Input is validated | Done | The server validates everything; the app validates for convenience only. Amounts are parsed to integer minor units (`core/money.dart`, tested) |
| Release build is not debuggable | Done, verified on the built app | Release is non-debuggable by default; shrinking is on; the release procedure uses `--obfuscate --split-debug-info` (`docs/runbooks/mobile-release.md`) |
| Errors do not expose internals | Done | Server errors use a stable envelope with codes; the app maps them to messages |

## MASVS-RESILIENCE

Not part of Level 1 (root detection, anti-tamper, obfuscation hardening). Decide with the client whether the risk
profile of a payments app warrants L2 resilience.

## MASVS-PRIVACY

| Control | Status | Evidence / task |
|---|---|---|
| Data minimisation | Done | The provider never sees the buyer's delivery address before payment; public provider pages expose a small fixed set of fields |
| Users can control notifications | Done | Per-category, per-channel preferences |
| Privacy notice and consent captured | **Open** | Consent records are a Phase 1 requirement that is not built yet; add before launch |

## How to verify on the release candidate

1. `apkanalyzer manifest print` shows `allowBackup=false`, `usesCleartextTraffic=false`, `debuggable` absent, and a minimal permission list.
2. `adb shell run-as <package>` on a release build cannot read the token store.
3. Intercept traffic with a proxy on a clean device: the app must refuse the proxy's certificate.
4. Search the APK strings for the API host, any `http://` and anything that looks like a key.
5. Screenshot the KYC and delivery-code screens: both must be blank.
