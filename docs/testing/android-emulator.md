# Android Emulator / Mock PNote Test Loop

This is the daily development loop. A physical phone is only needed for BLE,
the recording card firmware/audio path, and final release acceptance.

## Why not Expo Go or the web

- `expo-go` cannot load the custom `PNote` native module/AAR.
- Web cannot exercise the Android BLE/transfer path.
- The emulator can run the full JS/UI and a deterministic PNote mock.

## One-time setup

The Android SDK is expected at `D:/Android/Sdk` on this machine. The local AVD
is named `weknora-api34` (API 34, x86_64, Pixel 6). Add the tools to PATH for
the commands below:

```bash
export ANDROID_HOME=D:/Android/Sdk
export JAVA_HOME=D:/software/jdk-21.0.12.1+1
export PATH="/d/Android/Sdk/platform-tools:/d/Android/Sdk/emulator:/d/Android/Sdk/cmdline-tools/latest/bin:/d/software/jdk-21.0.12.1+1/bin:$HOME/.maestro/bin:$PATH"
```

```bash
# One-time on this machine: make the Aliyun Maven mirror visible to Gradle
# when Expo invokes the wrapper directly.
mkdir -p "$HOME/.gradle/init.d"
cp apps/mobile/tools/gradle/aliyun.init.gradle "$HOME/.gradle/init.d/weknora-aliyun.gradle"

sdkmanager "emulator" "system-images;android-34;google_apis;x86_64"
avdmanager create avd \
  -n weknora-api34 \
  -k "system-images;android-34;google_apis;x86_64" \
  --device "pixel_6"
```

Start it with hardware acceleration:

```bash
emulator -avd weknora-api34 -gpu swiftshader_indirect -no-audio -no-boot-anim
```

Wait until:

```bash
adb wait-for-device
adb shell getprop sys.boot_completed
# 1
```

## Build the emulator dev client

```bash
cd apps/mobile
npm run android:mock
```

`android:mock` sets:

```text
EXPO_PUBLIC_APP_ENV=development
EXPO_PUBLIC_PNOTE_MOCK=1
```

Start only the emulator (or stop a physical phone so Expo does not pick it).
After the first native build, JS changes use Metro fast refresh. If the app is
already installed and only JS changed:

```bash
cd apps/mobile
npm run start:mock
```

## WeKnora backend

Use the local server and reverse the emulator port:

```bash
adb reverse tcp:8080 tcp:8080
```

Or set the sign-in server URL to `http://10.0.2.2:8080` (the emulator's alias
for the host).

## What the mock does

`libs/mobile/shared/features/pnote/src/mock.ts` implements the same JS facade
as the native module:

- Scan finds `CB08`
- Connect emits battery, capacity, SN, firmware, gain, and two files
- Record/pause/continue/stop update `cmd:3`
- Transfer emits progress and completes with a bundled 3-second OGG
- Delete/clear emit `cmd:14`
- Gain emits `cmd:15/16`
- Playback uses the normal `expo-audio` local-file path

The mock is selected at bundle time only when `EXPO_PUBLIC_PNOTE_MOCK=1` is
present. It is not enabled in normal release builds.

## Maestro

The mock flow lives outside `.maestro/flows` so CI does not run it against a
real-device build:

```bash
maestro test \
  -e APP_ID=com.weknora.mobile \
  -e API_URL=http://localhost:8080 \
  -e EMAIL="$E2E_EMAIL" \
  -e PASSWORD="$E2E_PASSWORD" \
  .maestro/mock/recording.yaml
```

The existing CI workflow still uses an API 34 x86_64 emulator and Maestro
(`.github/workflows/e2e.yml`); the mock flow is for local UI development.

## What still needs a physical phone

- BLE scan/connect/pairing
- Physical recording button and firmware states
- Real microphone/noise/far-field quality
- Card file transfer, OGG conversion, real audio playback
- Final release APK install/upgrade/signing

Do not replace these with an emulator pass.

## Test layers

| Layer       | Command                                                | Device              |
| ----------- | ------------------------------------------------------ | ------------------- |
| Pure/state  | `npx nx test mobile-shared-features-pnote --runInBand` | none                |
| Data layer  | `npx nx test shared/data-access/weknora --runInBand`   | none                |
| UI/manual   | `npm run android:mock`                                 | emulator            |
| E2E         | `maestro test ...`                                     | emulator            |
| BLE/release | release APK + adb                                      | physical card/phone |
