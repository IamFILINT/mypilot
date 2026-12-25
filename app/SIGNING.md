# Code Signing and Notarization Guide

This guide documents exactly how MyPilot's release pipeline signs artifacts and
which GitHub repository secrets each job consumes. All secrets are optional:
every signing step degrades to an unsigned build when its secrets are absent,
so a fresh fork can cut a draft release without any credentials.

Three platforms are packaged by `.github/workflows/release.yml`:

| Job | Runner | Makers | Signing |
|---|---|---|---|
| `make` | `macos-latest` | DMG + update ZIP | Apple Developer ID + optional notarization |
| `make-windows` | `windows-latest` | Squirrel installer + RELEASES feed | Authenticode (optional) |
| `make-linux` | `ubuntu-latest` (Docker) | deb + rpm + AppImage | GPG detached signature (optional) |

---

## 1. macOS signing and notarization

### Required secrets

| Secret | Value |
|---|---|
| `SIGNING_IDENTITY` | `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_CERT_P12_BASE64` | `base64 -i certificate.p12` |
| `APPLE_CERT_PASSWORD` | Password used when exporting the `.p12` |
| `APPLE_ID` | Apple ID email (notarization only) |
| `APPLE_APP_SPECIFIC_PASSWORD` | `xxxx-xxxx-xxxx-xxxx` (notarization only) |
| `APPLE_TEAM_ID` | 10-character Team ID (notarization only) |

### How to produce them

1. **Team ID** — https://developer.apple.com/account > Membership Details.
2. **Developer ID Application certificate** — Xcode > Settings > Accounts >
   Manage Certificates > `+` > "Developer ID Application". Verify with:
   ```
   security find-identity -v -p codesigning
   ```
   Copy the full quoted string into `SIGNING_IDENTITY`.
3. **App-specific password** — https://appleid.apple.com/account/manage >
   App-Specific Passwords > Generate Password. Fill `APPLE_ID` with the same
   Apple ID email.
4. **`.p12` export** — Keychain Access > My Certificates > right-click the
   Developer ID Application certificate > Export. Set an export password, then:
   ```
   base64 -i certificate.p12 | pbcopy   # paste into APPLE_CERT_P12_BASE64
   ```

### How the workflow consumes them

- The `make` job runs `Resolve signing mode` first. `workflow_dispatch` honors
  the `signing-mode` input (`unsigned` / `signed` / `notarized`); tag pushes
  default to `notarized`. Both fall back to `unsigned` when
  `SIGNING_IDENTITY` or `APPLE_CERT_P12_BASE64` is missing, so a manual run on
  a fork without secrets still publishes.
- `signed` imports the `.p12` into a throwaway keychain and runs
  `npm run make` with only `SIGNING_IDENTITY` set, which enables `osxSign` but
  not `osxNotarize` (`app/app/forge.config.ts` only adds `osxNotarize` when
  `APPLE_ID` is set).
- `notarized` additionally passes `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`, which activates
  `osxNotarize` — Forge submits to Apple's notary service and waits for the
  ticket (5-60+ min, hence the 90-minute job timeout).
- `unsigned` sets `SKIP_SIGNING=1`, which disables `osxSign`/`osxNotarize` and
  triggers the ad-hoc `codesign --sign -` pass in the `postPackage` hook so
  macOS will still launch the bundle.

### Verifying a signed build

```bash
codesign -dvvv "app/app/out/make/MyPilot.dmg"      # or the .app inside
spctl --assess --type execute --verbose --ignore-cache \
  "path/to/MyPilot.app"
xcrun stapler validate out/make/*.dmg              # notarized builds only
```

---

## 2. Windows signing (optional)

### Required secret

| Secret | Value |
|---|---|
| `WINDOWS_SIGN_WITH_PARAMS` | `signtool` invocation parameters referencing `${{ secrets.WIN_CERT_BASE64 }}` material imported on the runner |

### Two supported approaches

**A. `WINDOWS_SIGN_WITH_PARAMS` (simplest)** — a single string passed to
`electron-winstaller`'s `signWithParams`, e.g. a `signtool sign` command that
points at a certificate file or a hardware token. Keep it self-contained; the
runner discards everything after the job.

**B. Azure Trusted Signing / HSM** — export the signing certificate material
into temporary files at the start of the job (the macOS p12 import step in
`release.yml` shows the pattern), then set:

```
WIN_CSC_LINK=<path-to-pfx>        # or WINDOWS_SIGN_WITH_PARAMS
WIN_CSC_KEY_PASSWORD=<pfx-password>
```

`@electron-forge/maker-squirrel` picks up either variable automatically.

### How the workflow consumes it

`make-windows` passes `WINDOWS_SIGN_WITH_PARAMS: ${{ secrets.WINDOWS_SIGN_WITH_PARAMS }}`
to `npm run make`. `forge.config.ts` only adds `signWithParams` to the Squirrel
maker when the value is non-empty, so an unset secret produces a normal unsigned
`MyPilot-Setup.exe`. No GPG/OpenSSL generation is needed — Authenticode
certificates come from a CA (or `New-SelfSignedCertificate` for local smoke
tests, which end users will see as untrusted).

---

## 3. Linux signing (optional)

### Required secrets

| Secret | Value |
|---|---|
| `LINUX_GPG_PRIVATE_KEY` | ASCII-armored private key: `gpg --armor --export-secret-keys KEYID` |
| `LINUX_GPG_PASSPHRASE` | Passphrase for that key |

### How to produce them

```bash
# Generate a signing-only key once (no expiry on the signing subkey recommended)
gpg --quick-generate-key "MyPilot Releases <support@mypilot.ir>" rsa4096 sign 0

KEYID=$(gpg --list-secret-keys --with-colons \
  | awk -F: '/^sec/{print $5; exit}')

gpg --armor --export-secret-keys "$KEYID" | pbcopy   # -> LINUX_GPG_PRIVATE_KEY
gpg --armor --export "$KEYID"                        # publish as the public key
```

Distribute the public key via your download page and a keyserver so users can
verify `MyPilot-x64.AppImage.asc` with:

```bash
gpg --import mypilot-release.asc
gpg --verify MyPilot-x64.AppImage.asc MyPilot-x64.AppImage
```

### How the workflow consumes it

The `make-linux` job is Docker-based. The Linux signing step (see
`release.yml` step "Sign Linux artifacts with GPG") imports
`LINUX_GPG_PRIVATE_KEY` into a temp `GNUPGHOME`, then signs every file in
`linux-release-assets/` with a detached `.asc` signature. When either secret is
missing the step is skipped entirely and the release ships unsigned — so the
secrets are safe to add later without editing the workflow.

---

## 4. Secret naming reference

Only these names are read by `.github/workflows/release.yml`. Do not use the
`APPLE_*` variants for the macOS identity/certificate — those are read from
the keychain, not from secrets:

| Consumed by | Secret |
|---|---|
| `make` | `SIGNING_IDENTITY`, `APPLE_CERT_P12_BASE64`, `APPLE_CERT_PASSWORD` |
| `make` (notarize) | `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| `make-windows` | `WINDOWS_SIGN_WITH_PARAMS` |
| `make-linux` | `LINUX_GPG_PRIVATE_KEY`, `LINUX_GPG_PASSPHRASE` |

Plus one repository **variable** (not a secret), required by all packaging jobs:

| Variable | Value |
|---|---|
| `BROWSER_USE_URL` | Git URL of the MyPilot browser-use fork to stage into the build |

---

## 5. Local unsigned smoke build

Local dev never needs credentials — set `SKIP_SIGNING=1` and Forge produces an
ad-hoc-signed macOS bundle or an unsigned Windows/Linux package:

```bash
cd app/app
SKIP_SIGNING=1 npm run make
```

The app falls back to system Python when `MYPILOT_SKIP_RUNTIME=1` is also set,
which cuts the relocatable CPython payload (~105 MB) out of the bundle.