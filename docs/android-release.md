# Android 打包（release APK）

> 从 `AGENTS.md` 拆出来的细节。日常改 JS/UI **不要**走这里——用 dev client + Metro 热更新即可（`cd apps/mobile && npm run android:mock` / `npm run start:mock`）。
> 只有真机验收、发布门禁、或改了 native/Kotlin/Manifest 时才需要读本文。

## 什么时候用哪个

| 场景                        | 命令                                                               | 说明                                                                                  |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| 只改 JS/UI                  | `bash apps/mobile/tools/gradle/fast-release.sh`                    | 只 rerun Expo bundle + 重打包；本机实测约 2–4 分钟（整包 `--rerun-tasks` 约 10 分钟） |
| 改了 native/Kotlin/Manifest | `APP_ABI=arm64-v8a bash apps/mobile/tools/gradle/build-release.sh` | 首次会重编 arm64 native；之后 JS-only 仍用 fast-release                               |
| 最终分发                    | `bash apps/mobile/tools/gradle/build-release.sh`                   | 不设 `APP_ABI`，构建全部 ABI 的 universal APK                                         |

## 本机验证过的完整链路

```bash
cd apps/mobile/android
export JAVA_HOME="D:/software/jdk-21.0.12.1+1"
export ANDROID_HOME="D:/Android/Sdk"
test -f ../tools/gradle/aliyun.init.gradle

# 本机 gradle wrapper 下载 services.gradle.org 会超时；优先使用已下载的 9.3.1 发行版
GRADLE_BIN=$(find "$HOME/.gradle/wrapper/dists/gradle-9.3.1-bin" \
  -path '*/gradle-9.3.1/bin/gradle' | head -1)
SENTRY_DISABLE_AUTO_UPLOAD=true "$GRADLE_BIN" assembleRelease \
  -I ../tools/gradle/aliyun.init.gradle --build-cache --parallel
```

- 产物：`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`。
- **必须设置 `SENTRY_DISABLE_AUTO_UPLOAD=true`**，否则没有 Sentry token 时 `SentryUpload` 任务会让构建失败。
- 当前 release 使用 **debug keystore**（`app/build.gradle` 的 `signingConfigs.debug`），仅用于真机联调，不能当正式发布包。
- 不要在没有确认的情况下改 release keystore / 上架配置。

## 为什么不能随手加参数

- **不要对整条 `assembleRelease` 加 `--rerun-tasks`**：它会重跑 1500+ 个 native/Java/Kotlin 任务；`fast-release.sh` 只对 `createBundleReleaseJsAndAssets` 加。
- **不要为了「打小包」在 JS-only 改动时切 `APP_ABI`**：ABI 集合变化会让 CMake/native 重新编译，反而更慢；固定 ABI 后再打 JS。
- **模拟器是 x86_64，不是 arm64**：只打 `APP_ABI=arm64-v8a` 的 APK 装模拟器会报 `SoLoaderDSONotFoundError: libreactnative.so`；模拟器验证用不带 `APP_ABI` 的 universal APK，或单独打 `APP_ABI=x86_64`。
- Gradle 使用 daemon、`--build-cache --parallel`；不要再加 `--no-daemon`。需要断网构建可设 `GRADLE_OFFLINE=1`。

## prebuild 相关

- `tools/plugins/withBuildPerf.js` 在 prebuild 时写入 Gradle caching / JVM 4G / 关闭 release PNG crunch；`prebuild --clean` 会重建 android，非 native 配置变化不要跑。
- `prebuild --clean` 会删 `android/`，所以 Maven 镜像脚本放 `apps/mobile/tools/gradle/`（受版本控制），不要只放 `android/`。
- `prebuild --clean` 前先停止 Gradle daemon，否则 Windows 上 `android/app/build/.../classes*.dex` 会被锁住报 EBUSY：

```bash
"$(find "$HOME/.gradle/wrapper/dists/gradle-9.3.1-bin" -path '*/gradle-9.3.1/bin/gradle' | head -1)" --stop
```

## 不要在 `.worktrees/` 里跑完整 native release

本机实测 arm64 的 CMake 任务会报 `ninja: manifest 'build.ninja' still dirty after 100 tries`（`react-native-compressor` / `nitro-*`），用 `subst` 缩短路径也会触发 codegen "different roots"。JS 验收改走主仓 universal APK，替换 `assets/index.android.bundle` 后重签再装；正式 native 包在主仓或 CI 构建。

## 装机与联调

```bash
adb devices
adb install -r -d apps/mobile/android/app/build/outputs/apk/release/app-release.apk
adb reverse tcp:8080 tcp:8080   # 手机用 http://localhost:8080 访问 PC 的果核后端
```
