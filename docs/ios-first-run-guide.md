# 第一次做 iOS：从零到手机装上果核

> 面向完全没碰过 iOS 的人。手工签名那条路在 [`ios-signing.md`](./ios-signing.md)，只有 EAS 走不通时才需要看。
> 本文所有命令都在 `apps/mobile` 下执行。

---

## 0 先搞懂三个名词（不用背，知道谁管谁就行）

| 名词                     | 是什么                                                     | 比喻                     |
| ------------------------ | ---------------------------------------------------------- | ------------------------ |
| **App ID**               | 苹果给这个 App 的身份证号，就是 `com.guohe.mobile`         | 身份证                   |
| **证书 Certificate**     | 证明「这个安装包是你们团队打的」                           | 公司的印章               |
| **描述文件 Profile**     | 一张清单：这个 App + 这枚印章 + 哪几台手机，允许装         | 通行证                   |
| **UDID**                 | 每台 iPhone 的唯一编号，40 个字符                          | 车牌号                   |
| **Ad Hoc 分发**          | 只给「通行证上写了牌照」的手机装，不用上架审核             | 内部通行证               |

关键规则：**iPhone 只认「通行证上写了你车牌号」的包**。所以同事那台机器必须先登记，而且苹果那边还有 24–72 小时处理期。这也是为什么这件事要第一天做。

另两个你会用到的网站：

- `developer.apple.com/account` —— 苹果开发者门户（就是付 $99 那个账号，要双重认证）
- `expo.dev` —— EAS 的网站，免费注册，用来下载证书和描述文件

**好消息**：走 EAS 这条路，证书和描述文件都**不用你手工建**，苹果门户里那些「Certificates / Profiles」你完全可以不点。手工建是备用路线。

---

## 1 登录 Expo（免费）

```bash
cd apps/mobile
npx eas-cli login
```

- 包名是 `eas-cli`，不是 `eas`（`npx eas` 会报 `could not determine executable to run`）。
- 没有 Expo 账号就先去 `https://expo.dev/signup` 注册一个，回来再 login。

## 2 建 EAS 项目

```bash
npx eas-cli init
```

会依次问：

| 提示                                              | 怎么答                                            |
| ------------------------------------------------- | ------------------------------------------------- |
| `Which account should own this project?`           | 选你自己的个人账号（不是某个组织）                |
| `Would you like to create a project ...?`          | `Y`                                               |
| `What's your iOS bundle identifier?`               | `com.guohe.mobile`（已经有了就直接回车）           |

跑完屏幕上会有一串 **projectId（形如 `3f2a1b4c-...-9d8e7f6a`）**，还有一句「can't write into app config」之类的提示——那是正常的，我们的 `app.config.ts` 是动态生成，EAS 改不进去。

**把这串 projectId 发我**，我写进配置里。

## 3 登记同事的 iPhone

```bash
npx eas-cli device:create
```

| 提示                             | 怎么答                                                   |
| -------------------------------- | -------------------------------------------------------- |
| `How would you like to register a device?` | 选 `Website`                                    |
| `What's the name of this device?`          | 随便，比如 `同事iPhone`                          |

然后 CLI 会打印一个 `https://expo.dev/register-device/xxxxxxxx` 的网址。

**把网址发到同事的 iPhone 上（微信/邮件都行），必须用 Safari 打开**：

1. Safari 打开网址 → 点「允许」下载描述文件
2. 手机「设置」顶部会出现「已下载描述文件」→ 进去点它 → 右上「安装」→ 输入锁屏密码 → 安装
3. 回到电脑执行 `npx eas-cli device:list`，能看到这台机器就成功了

这一步等于「把车牌号报给苹果」。之后 24–72 小时内苹果才认，所以**今天做完最好**。

## 4 告诉我做完，我来跑构建

我这边执行 `npx eas-cli build --profile development --platform ios`。这条命令会：

1. 让你（在浏览器里）登录苹果账号，可能给两次验证码
2. 自动建 Distribution 证书 + Ad Hoc 描述文件，把同事的设备写进去
3. 在 Expo 的服务器上完整编译一次这个小程序（60+ 个原生模块，第一次 15–40 分钟）
4. 结束时给一个安装链接（也可以从 expo.dev 扫码装）

### 装好之后还有一步，不然 App 点不开

**设置 → 隐私与安全性 → 开发者模式 → 打开 → 重启手机 → 重启后确认已打开**

iOS 16 以后，任何不是从 App Store 装的 App 都要先开这个，否则表现为「点图标没反应 / 闪退」。

---

## 5 关于苹果账号登录（大概率会被问）

`eas build` 会打开浏览器让你登录 Apple 开发者账号。两个常见卡点：

| 卡在哪                                   | 怎么办                                                                                         |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 要 6 位验证码                            | 会推到你另一台苹果设备上，直接输入                                                             |
| 要 **App 专用密码**（app-specific password） | 打开 `appleid.apple.com` → 登录和安全 → App 专用密码 → 生成，形如 `abcd-efgh-ijkl-mnop`，粘进去   |

---

## 6 如果 EAS 报 App ID / 推送能力不对（备用，通常不需要）

我们的配置要求推送权限（`aps-environment: production`）。EAS 一般会自动补齐，但它报错时才需要手工：

1. 浏览器打开 `https://developer.apple.com/account` → 登录
2. 点 **Certificates, Identifiers & Profiles**
3. 左侧点 **Identifiers**
4. 看列表里有没有 `com.guohe.mobile`：
   - **没有**：点右上角 `+` → 选 **App IDs** → Continue → 选 **App** → Continue
     - Description：`Guohe`
     - Bundle ID：选 **Explicit**，填 `com.guohe.mobile`
     - 往下滚，在 Capabilities 里勾上 **Push Notifications**
     - 右上 **Continue** → **Register**
   - **有**：点名字进去，勾上 **Push Notifications** → 右上 **Save**

> 只是「勾推送」这个动作，不用配 APNs 密钥，也不用建证书。

---

## 7 常见报错对照

| 现象                                        | 原因                                                       |
| ------------------------------------------- | ---------------------------------------------------------- |
| 门户登录后提示不是会员                      | 用的 Apple ID 不是付 $99 的那个                            |
| device:create 的链接 iPhone 打不开          | 用了 Chrome/微信内置浏览器；必须 **Safari**                |
| App 装上了但点不开 / 闪退                    | 开发者模式没开（见第 4 节最后一步）                        |
| 提示「无法验证 App / 无法安装」              | 设备还没过苹果 24–72 小时处理期，或者 profile 里没这台机器   |
| `npx eas` 报 `could not determine executable` | 包名是 `eas-cli`                                          |
| `eas build` 卡在 `Syncing capabilities`      | 按第 6 节手工勾 Push Notifications 再重试                   |
