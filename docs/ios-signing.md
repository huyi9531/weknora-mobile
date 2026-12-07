# iOS 签名材料准备（Windows 手工版）

> 用途：没有 Mac 的情况下，在 Apple 开发者门户手工做出 GitHub Actions 需要的三样东西——**Distribution 证书（.p12，含私钥）**、**Ad Hoc 描述文件（.mobileprovision）**、**团队 ID**。
> 关联：[`docs/ios-development-plan.md`](./ios-development-plan.md) 阶段 2、[`.agents/plans/2026-12-07T01-57-30-072Z-ios.md`](../.agents/plans/2026-12-07T01-57-30-072Z-ios.md)。
> 安全：本文只写占位符。**私钥、.p12、base64 产物一律不入库**，放仓库外（如 `D:/guohe-ios/`），因为本仓库会转 public。
> 第一次做 iOS、只想把 App 装到手机上：先看 [`ios-first-run-guide.md`](./ios-first-run-guide.md)，EAS 会自动做掉第 2–5 步，本文只在 EAS 走不通时用。

## 0 为什么私钥必须在这台 Windows 上生成

证书是「公钥 + Apple 签名」，私钥只存在生成 CSR 的那台机器上。CI 签名时 `codesign` 需要**私钥**，所以私钥必须随 `.p12` 一起进 GitHub Secrets。没有 Mac 也能做：CSR 用 openssl 出，导出 `.p12` 也用 openssl，全程不需要 Keychain。

## 1 前置检查

| #   | 项                     | 怎么查                                                              | 期望                                                                   |
| --- | ---------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1   | 账号角色               | 门户 → Membership details                                           | Account Holder / Admin（个人 $99 账号本身就是 Account Holder）          |
| 2   | 团队 ID                | 同上页面 `Team ID`                                                  | 10 位大写字母数字，如 `A1B2C3D4E5`                                      |
| 3   | App ID                 | Certificates, Identifiers & Profiles → Identifiers                  | 存在**明确（Explicit）**的 `com.guohe.mobile`；没有就按第 2 步建         |
| 4   | 同事设备 UDID          | Devices 列表                                                        | 至少 1 台；新加的设备 Apple 侧有 **24–72 小时**处理期                   |
| 5   | App ID 能力            | Identifiers → `com.guohe.mobile` → Capabilities                     | **Push Notifications 必须勾上**（原因见第 7 节坑 1）                    |

### 建 App ID（若不存在）

Identifiers → `+` → **App IDs** → Continue → **App** → Continue →

| 字段          | 填                                                                 |
| ------------- | ------------------------------------------------------------------ |
| Description   | `Guohe`                                                            |
| Bundle ID     | **Explicit**，填 `com.guohe.mobile`                                |
| Capabilities  | 勾 **Push Notifications**；其余先不勾（Bluetooth 不需要门户声明）   |

## 2 生成 CSR（这台 Windows，Git Bash）

```bash
mkdir -p /d/guohe-ios && cd /d/guohe-ios

openssl req -new -newkey rsa:2048 -nodes \
  -keyout dist.key -out dist.csr \
  -subj "/emailAddress=<你的 Apple ID 邮箱>/CN=Guohe Distribution/O=Guohe/L=Shenzhen/ST=Guangdong/C=CN"
```

- 产出 `dist.key`（私钥，**丢了只能吊销重签**）和 `dist.csr`（要上传的那一个）。
- 只接受 RSA 2048；不要用 ECDSA。
- 本机已验证：`openssl 3.5.6`（Git Bash 自带 `/mingw64/bin/openssl`）。

## 3 建 Distribution 证书

Certificates, Identifiers & Profiles → **Certificates** → `+` →

1. 选 **Apple Distribution** → Continue
2. Choose File → 上传 `dist.csr` → Continue
3. **Download** 得到 `distribution.cer`（DER 格式）

> Apple 每个会员年对 Distribution 证书数量有限制（目前 3 张）。建好别删重建，私钥丢了才吊销。

## 4 合成 .p12（这台 Windows）

```bash
cd /d/guohe-ios
openssl x509 -inform DER -in distribution.cer -out distribution.pem

openssl pkcs12 -export -legacy \
  -inkey dist.key -in distribution.pem \
  -name "Guohe Distribution" \
  -out dist.p12 -passout pass:<自定一个密码>
```

- **`-legacy` 不能省**：macOS 的 `security import` 对 OpenSSL 3 默认的 AES-256 p12 有兼容问题，3DES 才稳。
- `<自定一个密码>` 记下来，等于 GitHub Secret `IOS_CERT_PASSWORD`。
- 自检：`openssl pkcs12 -info -in dist.p12 -passin pass:<密码>`，能看到 `subject=... CN=Apple Distribution: <名字> (<TEAMID>)`。

## 5 建 Ad Hoc 描述文件

Certificates, Identifiers & Profiles → **Profiles** → `+` →

1. 选 **Ad Hoc**（在 Distribution 分组下）→ Continue
2. **App ID**：选 `com.guohe.mobile` → Continue
3. **Certificates**：勾第 3 步那张 Apple Distribution（**只能选一张**）→ Continue
4. **Devices**：勾同事的 iPhone（可以全选，但 100 台/年是硬上限）→ Continue
5. **Name**：`Guohe AdHoc`（这个名字后面要写进 workflow，等于 `IOS_PROFILE_NAME`）→ Generate
6. **Download** 得到 `Guohe_AdHoc.mobileprovision`

## 6 校验 + 上传 Secrets

### 本机校验描述文件（不需要 Mac）

```bash
cd /d/guohe-ios
openssl smime -inform der -verify -noverify -in Guohe_AdHoc.mobileprovision > profile.plist
grep -A4 ProvisionedDevices profile.plist      # 应看到 UDID
grep -A2 aps-environment profile.plist         # 应为 production
```

### 上传到 GitHub（明确路径，不用 `-A`）

```bash
cd /d/guohe-ios
base64 -w0 dist.p12 > dist.p12.b64
base64 -w0 Guohe_AdHoc.mobileprovision > profile.b64

gh secret set IOS_CERT_P12_BASE64   --body "$(cat dist.p12.b64)"      -R huyi9531/weknora-mobile
gh secret set IOS_PROFILE_BASE64    --body "$(cat profile.b64)"       -R huyi9531/weknora-mobile
gh secret set IOS_CERT_PASSWORD     --body "<第 4 步的密码>"           -R huyi9531/weknora-mobile
gh secret set IOS_TEAM_ID           --body "<10 位 Team ID>"          -R huyi9531/weknora-mobile
gh secret set IOS_SIGN_IDENTITY     --body "Apple Distribution: Guohe (<TEAMID>)" -R huyi9531/weknora-mobile
gh secret set IOS_PROFILE_NAME      --body "Guohe AdHoc"              -R huyi9531/weknora-mobile
```

`IOS_SIGN_IDENTITY` 必须和证书 subject 里的 CN 逐字一致（门户 Certificates 列表里显示的那串）。

## 7 会咬人的坑

1. **`aps-environment` 与 profile 不匹配 = 签名直接失败。**
   prebuild 生成的 `ios/app/app.entitlements` 里是 `aps-environment: <development>`（`expo-notifications` 插件默认 `mode: 'development'`），而 Ad Hoc 描述文件授予的是 **production**。所以：
   - App ID **必须**勾 Push Notifications（否则 profile 里根本没有这条 entitlement，报 `doesn't include the aps-environment entitlement`）；
   - 同时要把 `app.config.ts` 里 `expo-notifications` 的 `mode` 改成 `'production'`（我们没有 Mac，全程只用 ad hoc 分发，不存在 development 签名的场景）。
2. **`-legacy` 漏了就报 `security import` 失败**，报错信息完全看不出是 p12 编码问题。
3. **设备 24–72 小时处理期**：今天加进 profile，明天构建仍可能装不上。第一天就做。
4. **100 台设备/年/产品家族**是硬上限，设备删掉不返还名额。
5. **私钥丢失**只能吊销证书重签，且消耗年度 3 张额度。
6. 描述文件进 CI 时文件名要用 **UUID**（`<UUID>.mobileprovision`），否则 `PROVISIONING_PROFILE_SPECIFIER` 按名字找不到。

## 8 更省事的替代路线（可选）

如果你愿意花 1 次 EAS 免费构建：

```bash
cd apps/mobile && npx eas login && npx eas init
npx eas build --profile development --platform ios
```

EAS 会自动建证书、建 profile、把设备登记进 Apple，并在 expo.dev 的 Credentials 页面提供 **下载 `.p12` 与 `.mobileprovision`** 的按钮，可直接喂给 GitHub Actions。代价：消耗 1/15 次构建额度；好处：省掉第 2–5 步全部手工操作，也避开坑 1/2。

两条路线产物等价，选一条即可。
