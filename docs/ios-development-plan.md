# 果核 iOS 端开发方案（Windows-only · 零新增支出 · public 仓库路线）

> 状态：**方案待执行**，尚未落地任何 iOS 代码。本文写于 2026-12-04。
> 前提（用户 2026-12-04 确认）：只有 Windows 电脑；已有 Apple Developer 个人账号（$99 已付）；同事的 iPhone 与录音卡在同一处；**厂商同意公开 SDK**；**本仓库可转为 public**。
> 目标：在**不新增任何支出**（不租云 Mac、不买 Mac）的前提下，跑通"Windows 上写代码 → 云端编译 → 同事 iPhone 真机装包 → 录音卡 BLE 联调"的完整循环。

---

## 一、结论

**仓库转 public，用 GitHub Actions 的 macOS runner 当无边界的云端 Xcode。**

| 角色         | 方案                                                                      | 理由                                                                |
| ------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **主力构建** | **GitHub Actions** `macos-latest`（public 仓库 → **free and unlimited**） | 无次数限制，构建失败可以随便重试，这正是 Swift 首次开发最需要的东西 |
| **首包过渡** | EAS 免费档（15 次/月，0 配置）                                            | 在 workflow 搭好前，先用它拿到一个能装的包验证签名链路              |
| **额度备胎** | Codemagic（private 也支持 500 macOS 分钟/月）                             | 万一要临时转回 private，额度不断档                                  |

**决策依据**：厂商同意公开后，public 路线的唯一不可逆代价（代码永久公开、GPLv3）已被接受；而它换来的「构建次数无上限」恰好解决 Swift 原生开发最难的地方——**此前的 private 路线里，每 25–40 分钟的一次失败构建都在消耗有限额度，会反过来压制调试意愿**。

**装包链路**：GitHub Actions 构建 → ad hoc 签名 IPA → 推到 GitHub Pages → 同事 iPhone Safari 打开链接安装。全程免费，不依赖任何第三方分发服务。

**不变的架构约束**：装好一次 dev client 后，改 TS/TSX 走本机 Metro（秒级、不消耗任何构建）；只有 `.swift` / `app.config.ts` / podspec 改动才需要云端重建。所以 **Swift 仍然只做薄桥层**，逻辑留在已有的 `pure.ts` / `session.ts` 里——这条与仓库是否公开无关。

---

## 二、现状事实（已核）

### 2.1 本机实测

| 事实                                | 证据                                                                                                                                  | 状态                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| JS 层能在本机编出 iOS bundle        | `npx expo export --platform ios --output-dir /tmp/ios-export` 成功，72 秒，产出 16 MB Hermes 字节码 `_expo/static/js/ios/entry-*.hbc` | ✅ 实测                            |
| 本机生成不了 iOS 原生工程           | `@expo/cli` 源码 `build/src/prebuild/resolveOptions.js:187`：`// Skip prebuild for iOS on Windows` → 静默过滤掉 ios                   | ✅ 实测                            |
| 本机不能编译 iOS                    | `npx expo run:ios` 仅 macOS（官方 CLI 文档）                                                                                          | 📄 官方                            |
| EAS CLI 可用                        | `eas-cli/27.11.0 win32-x64`                                                                                                           | ✅ 实测                            |
| WSL2 Ubuntu 已装                    | `wsl -l -v`                                                                                                                           | ✅ 实测                            |
| 没有 `ios/` 目录、没有 `eas.json`   | `ls apps/mobile`                                                                                                                      | ✅ 实测                            |
| 录音卡 iOS 库只能真机               | `docs/pnote-ios-sdk/libPNote.a` 是 26 个 arm64 目标文件（`LC_VERSION_MIN_IPHONEOS 11.0`），无 x86_64 / arm64-simulator 切片           | ✅ 实测（见 AGENTS.md 录音卡章节） |
| `app.config.ts` 缺 iOS 蓝牙权限描述 | 全文 grep 无 `NSBluetoothAlwaysUsageDescription` / `UIBackgroundModes`                                                                | ✅ 实测                            |

### 2.2 免费额度的官方口径

| 服务                         | 免费额度                                                                                                                                                                                                        | 出处                                                                                                                                                                     | 状态              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| **GitHub Actions**           | **public 仓库："Use of the standard GitHub-hosted runners is free and unlimited on public repositories"，`macos-latest`（M1 arm64、3 核、7 GB）在标准 runner 表内**；private 仓库 Free 档仅约 200 macOS 分钟/月 | [Runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)、[Billing](https://docs.github.com/en/actions/concepts/billing-and-usage) | 📄 官方           |
| **EAS Build**                | **15 iOS + 15 Android 构建/月**；低优先级队列（高峰可等 90+ 分钟）；45 分钟超时                                                                                                                                 | [expo.dev/pricing](https://expo.dev/pricing)                                                                                                                             | 📄 官方           |
| **Codemagic**                | 500 macOS M2 分钟/月，1 并发，单次上限 120 分钟（private 也可用）                                                                                                                                               | [codemagic.io/pricing](https://codemagic.io/pricing/)                                                                                                                    | 📄 官方           |
| iOS 真机开发包必须有付款账号 | "An Apple Developer account … is required when using Expo Build to create iOS device builds"                                                                                                                    | [Expo 官方](https://docs.expo.dev/app-signing/apple-developer-program-roles-and-permissions/)                                                                            | 📄 官方（已满足） |

### 2.3 分发与装机

| 事实                                                                                                                                        | 出处                                                                                                     | 状态    |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------- |
| ad hoc 的 provisioning profile 只放**构建时已在名单里的 UDID**                                                                              | [Internal distribution](https://docs.expo.dev/build/internal-distribution)                               | 📄 官方 |
| **`eas device:create` 注册设备不会立刻进 Apple**：只有设备第一次被包含进 profile（新的 internal build 或 `eas build:resign`）才进开发者门户 | [expo/expo commit 3153cc5](https://github.com/expo/expo/commit/3153cc5071c846cd8b3bac998278a99c5258b9c6) | 📄 官方 |
| 新/续期会员账号的设备有 **24–72 小时** Apple 处理期                                                                                         | 同上                                                                                                     | 📄 官方 |
| iOS 16+ 装 development build 必须先开**开发者模式**并重启手机                                                                               | 同上                                                                                                     | 📄 官方 |
| **Xcode 15.3 起 `ad-hoc` 导出方式改名 `release-testing`**                                                                                   | `xcodebuild -exportArchive` 的 `method` 取值变更                                                         | 📄 官方 |
| ad hoc 每会员年每产品家族最多 100 台设备                                                                                                    | [Devices overview](https://developer.apple.com/help/account/devices/devices-overview/)                   | 📄 官方 |
| private 仓库的 GitHub Pages 需要付费计划；public 仓库 Free 档即可（站点本身公开）                                                           | GitHub Pages 计划要求                                                                                    | 📄 官方 |

### 2.4 公开前审计结果（本轮已跑）

**密钥扫描（970 个 commit 的完整历史）——全部误报，无真实凭证：**

| 扫描串        | 命中 | 实际内容                                                                                                         | 判定      |
| ------------- | ---- | ---------------------------------------------------------------------------------------------------------------- | --------- |
| `sk-`         | 9    | 全是 `ask-user` / `task-1` / `risk-` 之类的单词片段                                                              | ✅ 误报   |
| `AKIA`        | 1    | `services/weknora` 里检测正则 `\b(AKIA\|ASIA)[0-9A-Z]{16}` 与测试样例 `AKIAIOSFODNN7EXAMPLE`（AWS 官方示例 key） | ✅ 误报   |
| `AIza`        | 1    | 同上，敏感信息检测正则                                                                                           | ✅ 误报   |
| `ghp_`        | 1    | 测试样例 `ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345`                                                                  | ✅ 误报   |
| `-----BEGIN`  | 1    | `------BEGIN------` 拼接字符串 + `-----BEGIN [A-Z ]*PRIVATE KEY-----` 检测正则                                   | ✅ 误报   |
| `eyJhbGci`    | 1    | 测试里的假 JWT `eyJhbGciOiJIUzI1NiJ9.payload.signature`                                                          | ✅ 误报   |
| `JWT_SECRET=` | 1    | `.env.example` 空值、`docker-compose.yml` 的 `${JWT_SECRET:-}`                                                   | ✅ 占位符 |

**其他审计项：**

| 项                                    | 结果                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env` 是否进过历史                   | ❌ 从未；历史上只有 `.env.example` / `.env.lite.example` / `.env.template`                                                                                                |
| `.agents/ledger.md` 是否含敏感信息    | ✅ 无（86 行，只提到产品文案里的"密码"二字）                                                                                                                              |
| 生产域名 `mh.sgszai.com` 是否在历史里 | **是**（3 个 commit）。但该域名已编译进 App 二进制，任何人 `strings` 即可拿到，**不构成新增泄露**；为它做历史重写（force push）收益为负，**接受保留**                     |
| 服务器路径 `/opt/weknora-lite/...`    | 只在**未提交**的 `AGENTS.md` 工作区改动里，历史中无（`git log -S` 无命中）→ 提交前处理即可                                                                                |
| 厂商 SDK 二进制                       | `docs/pnote-android-sdk/*.aar`、`apps/mobile/modules/pnote/android/libs/**/*.aar`、`docs/pnote-ios-sdk/{libPNote.a,PNode.h}`、两份 SDK 开发文档 —— 用户已确认厂商同意公开 |
| LICENSE                               | GNU GPL v3（根目录）—— 公开即合规，但代码永久可被他人取用，已知情接受                                                                                                     |

---

## 三、方案选择

### 3.1 候选对比

| 方案                              | 新增支出          | 每月可用 iOS 构建次数  | 首次配置成本                         | 判定                                                                   |
| --------------------------------- | ----------------- | ---------------------- | ------------------------------------ | ---------------------------------------------------------------------- |
| **GitHub Actions（public 仓库）** | 0                 | **不限**               | 高（workflow + 证书注入 + IPA 托管） | ✅ **主力**                                                            |
| **EAS 免费档**                    | 0                 | 15                     | **0**                                | ✅ **首包过渡**（验签名链路），之后可停用                              |
| **Codemagic 免费档**              | 0                 | 20–25（private 也可）  | 中                                   | ⚠️ 备胎：万一临时转回 private                                          |
| GitHub Actions（private 仓库）    | 0                 | 5–8（≈200 macOS 分钟） | 高                                   | ❌ 比 EAS 还少，不做                                                   |
| 租云 Mac                          | $25–60            | 不限                   | 低                                   | ❌ 要钱                                                                |
| 买二手 M1 Mac mini                | $300+             | 不限                   | 低                                   | ❌ 要钱                                                                |
| Windows 上跑 macOS 虚拟机         | —                 | —                      | —                                    | ❌ 违反 Apple EULA，RN 0.86 + Xcode 在虚拟化下极不稳定                 |
| Expo 云模拟器                     | Starter（$19/月） | —                      | —                                    | ❌ 要钱，且 `libPNote.a` 只有真机切片                                  |
| 免费 Apple ID 签名                | 0                 | 不限                   | —                                    | ❌ 免费签名只能在插着 iPhone 的 Mac 上做；7 天过期、最多 3 台          |
| Expo Go 直接跑                    | 0                 | —                      | —                                    | ❌ 不含 `react-native-compressor` / `nitro-cookies` / PNote 等原生模块 |

### 3.2 为什么 public + GitHub Actions 是现在的最优

1. **构建次数不再约束开发节奏**。Swift 首次开发必然反复编译失败，额度制会让人不敢改、不敢试；无限次把"失败"重新变成廉价信息。
2. **托管链路可以全在 GitHub 内闭合**：public 仓库的 GitHub Pages 免费可用 → IPA + `manifest.plist` + 安装页一起发布，不需要额外服务器、不需要第三方分发服务。
3. **不引入新的账号与密钥托管**：仓库 secrets 存签名证书即可。
4. **代价已被接受**：代码永久公开 + GPLv3（用户在知情下同意）。

### 3.3 公开后仍然存在、必须提前知道的三个代价

| #   | 代价                        | 说明                                                                                                                                                        | 是否可逆                                       |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1   | **代码永久公开**            | GPLv3 下任何人可取用（含商用），衍生作品须同样 GPLv3。即使以后转回 private，已被 clone/fork 的部分收不回来                                                  | ❌ 不可逆                                      |
| 2   | **构建产物也公开**          | public 仓库的 Pages / Release 上的 ad hoc IPA 是**任何人都能下载**的。签名只阻止"安装到未登记设备"，不阻止"下载后反编译"。Hermes 字节码与资源文件都可被分析 | ❌ 不可逆（除非把 IPA 改托管到需要鉴权的地方） |
| 3   | **Actions 的 fork PR 风险** | 默认情况下 secrets 不会传给 fork 的 PR workflow，但仍应在设置里确认「Send write tokens to workflows from pull requests」处于关闭状态                        | ✅ 可关                                        |

> 代价 2 的实际影响有限：源码本来就公开了，IPA 的内容不超出源码范围；但它意味着**别人能拿你的包做逆向**，包括里面的 UI 文案、提示词、接口调用顺序。

### 3.4 public 路线要自己补的 6 件事

EAS 白送的这些，换成 GitHub Actions 后都要自己做：

| 能力              | 自己怎么做                                                                                                                                                         | Windows 上能做吗   | 难度   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | ------ |
| distribution 证书 | `openssl req -new` 生成 CSR（带私钥）→ Apple 门户上传 → 下载 `.cer` → `openssl x509 -inform DER -in cert.cer -out cert.pem` → `openssl pkcs12 -export` 合成 `.p12` | ✅ 全程 openssl    | 中     |
| 设备 UDID         | ① `libimobiledevice` 的 `idevice_id -l`（Windows 有预编译版，需 iTunes 驱动）；② 或第三方 UDID 网页服务（同事在 iPhone Safari 装描述文件）                         | ✅                 | 中     |
| ad hoc profile    | Apple 门户网页手工创建：选 App ID + distribution 证书 + 勾设备                                                                                                     | ✅                 | 低     |
| 构建              | workflow：`expo prebuild -p ios` → `pod install` → `xcodebuild archive` → `xcodebuild -exportArchive`（`method: release-testing`）                                 | ✅（在 runner 上） | **高** |
| 安装托管          | 推到 `gh-pages`：`app.ipa` + `manifest.plist` + `index.html`（含 `itms-services://?action=download-manifest&url=…`）                                               | ✅                 | 中     |
| 更新通道          | 不做 EAS Update：dev client + Metro 已覆盖联调；同网段即可                                                                                                         | —                  | —      |

**workflow 骨架（阶段 4 落地时按此展开）：**

```yaml
name: ios-adhoc
on:
  workflow_dispatch: # 手动触发，避免每次 push 都烧构建时间
jobs:
  build:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - name: 注入签名材料
        run: |
          echo "${{ secrets.IOS_CERT_P12_BASE64 }}" | base64 -d > /tmp/cert.p12
          security create-keychain -p ci ci.keychain
          security import /tmp/cert.p12 -k ci.keychain -P "${{ secrets.IOS_CERT_PASSWORD }}" -T /usr/bin/codesign
          mkdir -p ~/Library/MobileDevice/Provisioning\ Profiles
          echo "${{ secrets.IOS_PROFILE_BASE64 }}" | base64 -d > ~/Library/MobileDevice/Provisioning\ Profiles/profile.mobileprovision
      - name: 生成 iOS 工程
        working-directory: apps/mobile
        run: npx expo prebuild -p ios --no-install
      - name: Pods
        working-directory: apps/mobile/ios
        run: pod install
      - name: Archive + 导出 ad hoc IPA
        working-directory: apps/mobile/ios
        run: |
          xcodebuild archive -workspace *.xcworkspace -scheme guohe -archivePath /tmp/app.xcarchive \
            CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="${{ secrets.IOS_SIGN_IDENTITY }}" \
            PROVISIONING_PROFILE_SPECIFIER="${{ secrets.IOS_PROFILE_NAME }}"
          xcodebuild -exportArchive -archivePath /tmp/app.xcarchive -exportPath /tmp/ipa \
            -exportOptionsPlist ExportOptions.plist   # method = release-testing
      - name: 发布到 gh-pages
        run: |
          git checkout --orphan gh-pages
          cp /tmp/ipa/*.ipa app.ipa
          # manifest.plist / index.html 见 docs/ios-development-plan.md 阶段 4
          git add -f app.ipa manifest.plist index.html
          git commit -m "ios adhoc $(date +%F-%H%M)"
          git push -f origin gh-pages
```

**三个具体坑：**

1. **`ad-hoc` 已改名 `release-testing`**（Xcode 15.3 起）。写旧名会在新 Xcode 上报弃用错误。
2. **混合方案（EAS 注册设备 + GH Actions 构建）是死路**：`eas device:create` 不写 Apple 门户，必须等一次 EAS 构建把设备纳入 profile。所以 UDID 只能自己拿，或者**干脆先用 EAS 出首包**（顺便把设备注册进 Apple），之后 GH Actions 沿用同一份 profile。
3. **`security import` 后要 `security set-key-partition-list`**，否则 `codesign` 会报"user interaction is not allowed"（headless runner 上必踩）。

---

## 四、实施步骤

> 顺序原则：**可逆的先做，不可逆的（翻 public）最后做**。所有代码与配置都能在 private 仓库里先写完，翻 public 只是最后一下。

### 阶段 0：本地零成本准备（不消耗任何额度，不需要 Mac）

1. **补 iOS 权限配置**（`apps/mobile/app.config.ts`）：
   - `ios.infoPlist.NSBluetoothAlwaysUsageDescription`（中文说明，必填，否则真机直接拒授权）
   - `ios.infoPlist.UIBackgroundModes: ['bluetooth-central']`
2. **补 `EXPO_PUBLIC_PROJECT_ID`**：`app.config.ts` 的 `updates.url` 是 `https://u.expo.dev/${projectId}`，缺它会是 `undefined`。
3. **写 Swift 薄桥**：`apps/mobile/modules/pnote/ios/`（`PNoteModule.swift` + `PNote.podspec` + 链接 `libPNote.a`），`expo-module.config.json` 加 `"ios"`。要点：
   - `PNode.h` 是 ObjC，Swift 需要 bridging header 或 module map；
   - `libPNote.a` 用 podspec 的 `vendored_libraries` 引入（路径指向 `docs/pnote-ios-sdk/`，或像 Android 的 AAR 一样放两处）；
   - **日志不要用 `NSLog`**（Windows 上看不到手机系统日志）：统一 `sendEvent('logInfo', …)` 发给 JS，由 JS `console.log` 在 Metro 终端打印。
4. **WSL 里生成 iOS 工程做静态检查**（见第七节 V1）。
5. **脱敏 `AGENTS.md`**：提交前把 `/opt/weknora-lite/...` 这类服务器路径抽象成 `<数据目录>` / `<配置目录>`（域名保留，理由见 2.4）。

**验收**：`npx expo export --platform ios` 成功；WSL 生成的 `ios/` 里 `Info.plist` 含蓝牙描述与 `UIBackgroundModes`；`Podfile` 含 `pnote` pod。
**反例**：只改 `app.config.ts` 没重建 dev client → 手机上仍然没有蓝牙权限弹窗。

### 阶段 1：拿 UDID（两条路，选一）

| 路线               | 做法                                                                                                                    | 代价                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A（推荐）          | `npx eas device:create` 生成注册链接 → 同事 iPhone Safari 打开 → 装描述文件 → 设备出现在 EAS 列表                       | 免费，但要靠**一次 EAS 构建**才能让设备进 Apple 门户（阶段 3 顺带完成） |
| B（纯 GH Actions） | Windows 装 `libimobiledevice`（需 iTunes 驱动）→ 同事手机插 USB → `idevice_id -l` 拿到 UDID → 在 Apple 门户手工添加设备 | 完全免费，不依赖 EAS                                                    |

**注意 24–72 小时处理期**：新会员的设备首次加进 profile 后，Apple 侧还要处理一段时间，所以**第一天就做**。

**验收**：`eas device:list` 或 Apple 门户 Devices 列表里出现同事的设备。

### 阶段 2：证书与 profile（Apple 门户手工，0 成本）

1. `openssl req -new -newkey rsa:2048 -nodes -keyout dist.key -out dist.csr -subj "/CN=Guohe Distribution"`（在 Windows 的 Git Bash 里就能跑）
2. 门户 → Certificates → `+` → **Apple Distribution** → 上传 CSR → 下载 `.cer`
3. `openssl x509 -inform DER -in dist.cer -out dist.pem` → `openssl pkcs12 -export -inkey dist.key -in dist.pem -out dist.p12`
4. 门户 → Profiles → `+` → **Ad Hoc** → 选 App ID `com.guohe.mobile` → 选上一步的证书 → 勾设备 → 下载 `.mobileprovision`
5. 把 `dist.p12`（base64）、密码、`.mobileprovision`（base64）、证书身份名存进 GitHub 仓库 secrets

**验收**：本地 `openssl pkcs12 -info -in dist.p12` 能读出证书；profile 的 `ProvisionedDevices` 含同事 UDID。

### 阶段 3：出第一个 dev client（先走 EAS，1 次额度）

```bash
cd apps/mobile && npx eas login && npx eas init
npx eas build --profile development --platform ios
```

**为什么先走 EAS**：它把签名、profile、设备注册、装机链接一次做完，是验证「Swift 模块能链上 + 能装到手机」的最短路径。同时这一步会把阶段 1 的设备正式写进 Apple 门户，后续 GH Actions 可直接复用。

装上后：进「设置 → 隐私与安全性 → 开发者模式」开启 → 重启手机。

**验收**：App 能启动、登录成功、录音 Tab 里 `isPNoteAvailable()` 为 true。
**反例**：仍提示「录音卡模块不可用，请确认安装的是 Android 正式包」（`native.ts` 兜底文案）→ pod 没链上，改 podspec 再来。

### 阶段 4：搭 GitHub Actions（主力，取代 EAS）

按 3.4 的 workflow 骨架落地，先在 private 仓库跑通（**private 也能跑，只是计费**，一次 25–40 分钟），确认能产出可安装的 IPA，再翻 public。

**验收**：Actions 里手动触发一次，产出 `app.ipa`；同事用 Pages 链接装上，`isPNoteAvailable()` 为 true。
**反例**：`codesign` 报 "user interaction is not allowed" → 漏了 `security set-key-partition-list`。

### 阶段 5：翻 public（不可逆，最后一步）

1. 确认 `git status` 干净、`AGENTS.md` 已脱敏、`npm ci` 能在干净环境跑通
2. 写 `README` 说明「果核 = 果核的私有应用，fork 自 `RonasIT/open-webui-react-native`，GPLv3」
3. 仓库 Settings → 确认「Send write tokens to workflows from pull requests」**关闭**
4. `gh repo edit huyi9531/weknora-mobile --visibility public`（**不可逆，执行前最后一次确认**）
5. 开启 Pages（gh-pages 分支）

### 阶段 6：联调循环（不消耗任何构建）

```bash
cd apps/mobile && npx expo start --dev-client    # Metro 跑在这台 Windows 上
```

| 改动                                          | 生效方式            | 构建次数           |
| --------------------------------------------- | ------------------- | ------------------ |
| TS/TSX（页面、`session.ts`、`pure.ts`、样式） | Metro 热更新        | 0                  |
| `app.config.ts` / `.swift` / podspec          | 触发一次 GH Actions | 1（public 下不限） |

**日志**：Metro 终端（JS + Swift 转发的 log）+ Sentry（`SENTRY_DSN` 必须在构建时注入，否则该包无 Sentry；无 token 时设 `SENTRY_DISABLE_AUTO_UPLOAD=true`）。

**验收**：扫到录音卡 → 连接 → 录音 → 停止 → 拿到卡上报的文件名 → 传输 → 上传，全链路走通一次。
**反例**：传输中途 App 被系统挂起（见第六节风险 3）。

---

## 五、构建纪律（public 后约束从"额度"变成"时间"）

额度没了，但每次构建仍要等 25–40 分钟（macOS runner 冷启动 + pod install + 全量编译），所以：

1. **发构建前过三关**：`npx tsc` 通过、`npx expo export --platform ios` 通过、WSL 里 `expo prebuild -p ios --no-install` 通过。
2. **workflow 用 `workflow_dispatch` 手动触发**，不要 `on: push`——否则每次改 TS 都会白跑一次原生构建。
3. **一次只改一件事**：podspec + app.config + Swift 逻辑同时改，失败时无法定位。
4. **缓存 Pods 与 DerivedData**（`actions/cache`）能把重复构建从 40 分钟压到 15 分钟左右，值得在阶段 4 一起做。

---

## 六、风险与对策

| #   | 风险                                                | 依据                                                                                                                                                                                                                                             | 对策                                                                    |
| --- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| 1   | **设备 24–72 小时 Apple 处理期**                    | Expo 官方 commit 3153cc5                                                                                                                                                                                                                         | 第一天就注册设备                                                        |
| 2   | **`codesign` 在 headless runner 上失败**            | "user interaction is not allowed"                                                                                                                                                                                                                | `security set-key-partition-list -S apple-tool:,apple: -s -k ci` 必须做 |
| 3   | **iOS 后台只有约 10 秒窗口**，长录音传输会被挂起    | [Apple Core Bluetooth 后台文档](https://developer.apple.com/library/archive/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/CoreBluetoothBackgroundProcessingForIOSApps/PerformingTasksWhileYourAppIsInTheBackground.html) | 必须做 `CBCentralManager` 状态恢复；先在前台跑通传输，再做后台          |
| 4   | 25 分钟录音的传输时长未知                           | 判断                                                                                                                                                                                                                                             | 先用 5 分钟录音验证链路，再逐步加长                                     |
| 5   | `libPNote.a` 内嵌 BabyBluetooth，可能与 RN 符号冲突 | 判断（未验证）                                                                                                                                                                                                                                   | 首次失败优先怀疑这里，试 `-ObjC` / `-force_load`                        |
| 6   | Sentry 无 auth token 导致构建失败（Android 已踩）   | 仓库 AGENTS.md                                                                                                                                                                                                                                   | `SENTRY_DISABLE_AUTO_UPLOAD=true` 或配 token                            |
| 7   | **构建产物公开可下载**（public 仓库）               | 见 3.3 代价 2                                                                                                                                                                                                                                    | 已知情接受；若不接受，把 IPA 改托管到需鉴权的自有服务器                 |
| 8   | fork PR 触发 workflow                               | —                                                                                                                                                                                                                                                | 关闭「Send write tokens to workflows from pull requests」               |
| 9   | ad hoc 100 台/年上限                                | Apple Devices overview                                                                                                                                                                                                                           | 只注册真正要测的机器                                                    |

---

## 七、待验证项（写代码前先花 30 分钟验掉）

| #   | 待验证                                                                 | 怎么验                                                     | 失败怎么办                                            |
| --- | ---------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------- |
| V1  | **WSL 里 `expo prebuild -p ios` 能生成 `ios/`**                        | WSL 里跑一次，看 `ios/Info.plist`、`Podfile`               | 放弃本地静态检查，全靠 CI 暴露问题（时间成本↑）       |
| V2  | **Swift for Windows 的 `swiftc -parse` 能挡语法错**                    | 装 Swift 工具链，对 `PNoteModule.swift` 跑 `swiftc -parse` | 放弃，改为手写时极度小心                              |
| V3  | `libimobiledevice` 的 `idevice_id -l` 在 Windows 上能读到 iPhone       | 装预编译版 + iTunes 驱动，插同事手机试                     | 退回路线 A（EAS device:create）                       |
| V4  | `idevicesyslog` 能否抓同事手机的系统日志                               | 同上                                                       | 完全依赖 Metro + Sentry + Swift 日志转发              |
| V5  | macOS runner 上 `pod install` 能吃下这个项目的 63 个 expo 模块 + nitro | 阶段 4 第一次跑就知道                                      | 用 `pod install --repo-update`，或固定 CocoaPods 版本 |

---

## 八、不做的事（明确边界）

- **不做 iOS 模拟器适配**：`libPNote.a` 只有真机切片。
- **不做 TestFlight 流程**：ad hoc 装机免审核。
- **不碰 App Store 提交流程**：等要对外发版再说（届时需蓝牙硬件说明材料，判断）。
- **不改 `libs/shared/data-access/weknora/**` 与现有页面**：iOS 复用同一套数据层与 UI。
- **不为 iOS 引入新依赖**：除非 `libPNote.a` 要求某个系统 framework（在 podspec 里声明 `s.frameworks`）。
- **不做历史重写**：`mh.sgszai.com` 留在历史里（理由见 2.4）。

---

## 九、方案失效时怎么升级

| 触发条件                          | 换什么方案                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------- |
| GH Actions 跑不通 Pods（V5 失败） | 退回 EAS 15 次/月 + Codemagic 500 分钟（private 也支持）                          |
| 不想让 IPA 公开可下载             | IPA 改托管到需鉴权的自有服务器（`mh.sgszai.com` 加 nginx basic auth），源码仍公开 |
| 需要发包给外部客户                | TestFlight 外部测试（Beta App Review）或 ad hoc（收 UDID）                        |
| 某天允许花钱                      | 租 2–3 天云 Mac（$25–60）换秒级编译反馈；长期做则二手 M1 Mac mini（$300–400）     |

---

## 十、一句话总结

**厂商放行 + 仓库可公开这两个条件一到位，iOS 开发的最大成本就从「等免费额度」变成「等 CI」**：GitHub Actions 无限次构建 + Metro 热更新，是 Windows-only 能做到的最接近"本地编译"的体验。剩下的硬骨头只有一块——iOS 的后台 BLE 窗口，那个跟花钱没关系。
