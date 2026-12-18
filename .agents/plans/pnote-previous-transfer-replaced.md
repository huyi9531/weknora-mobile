# previous transfer replaced 误杀与残留传输修复

## 背景（已核实）

- 用户截图：录音 Tab 设备 Sheet 顶部红字与 12 月 15 日 09:43 录音（13.9MB / 2:01:24）条目均显示 `previous transfer replaced`，按钮为「重试」，点击重试持续失败。
- 来源：`PNoteModule.kt:240` / `PNoteModule.swift:297` 在每次 `startTransfer` 开头无条件 `cancelTransfer("previous transfer replaced")`；只要原生 `transferName` 还残留，就发出同名 `onTransferError`。
- JS `handleTransferError`（`session.ts:861-880`）在 `pending?.name === error.name` 时 reject 新 pending；且无论是否匹配都 `setState({ error: message })`。
- JS 丢弃 pending 的路径没有通知原生停止：`failPendingTransfer`（断连 `session.ts:592/1634/2160`、`closeConnection`）、`cancelPendingTransfer` 被 `release()`（`session.ts:372`，页面释放）与 `setForeground(false)`（`session.ts:1974`，进后台）调用；原生 `closeConnect`（`PNoteModule.kt:73-77`）也不清 `transferName`。
- 后果：同名文件重试 → 新 pending 立刻被残留的旧名错误事件 reject，且这次 `startGetFile` 又留下新的残留，形成「点重试必然瞬间失败」的死循环。重启 App（模块重建）可恢复。

## 目标

1. 原生清理旧传输不再作为错误事件发给 JS：`startTransfer` 替换旧传输静默；`closeConnect` / idle 断开时静默清理 `transferName`。
2. JS 侧所有放弃 pending 的路径（进后台、页面释放、断连、用户断开）通知原生 `stopTransfer`；原生 `stopTransfer` 即使 `PNote.stopGetFile` 抛异常也要完成 `cancelTransfer`。
3. JS `handleTransferError` 只处理与当前 pending 同名的错误；无主 / 旧名错误只记日志，不污染 `error` 状态也不清 `transfer`。

## 不做

- 不改传输协议、不改 60s watchdog 时长与 `backgroundSync` 守卫逻辑。
- 不新增依赖；不改 iOS 与 Android 既有差异（仅对齐上述两处清理）。
- 不做真机 BLE 验证（无卡在手时以单测 + 编译 + 模拟器为准，并在结果中注明）。

## 验收

1. 新增 session 单测：A 传输进行中收到 `name=B / previous transfer replaced` → A 的 promise 不 settle、`state.error === ''`、`state.transfer` 仍为 A。反例：改回旧 `handleTransferError` 该断言失败。
2. 新增 session 单测：进后台（未开 `backgroundSync`）放弃进行中的传输 → promise reject `App 已进入后台` 且 `pnote.stopTransfer('note.opus')` 被调用。
3. 新增 session 单测：`release()` 放弃进行中的传输 → promise reject `页面已关闭` 且 `pnote.stopTransfer` 被调用。
4. 新增 session 单测：卡断开事件（`cmd:2 connect_state=false`）与 `session.disconnect()` 放弃传输 → `pnote.stopTransfer` 被调用（各一条）。
5. 新增 session 单测：传输被放弃后迟到的 `onTransferError` 不再写 `state.error`。
6. 显式新增：同名错误（`name === pending.name`）仍 reject 并设置错误消息（`record_file_state=1` → `录音卡上找不到这个文件，请刷新文件列表。`）。
7. Android `:pnote:compileReleaseKotlin` 通过；`PNoteModule.kt` 中 `startTransfer` 使用 `cancelTransfer(..., notify = false)`、`closeConnect` / `idleDisconnect` 清理 `transferName`、`stopTransfer` 用 `runCatching` 后仍调 `cancelTransfer`。
8. iOS `PNoteModule.swift` 同三处对齐（`cancelTransfer(message:notify:)`、`beginTransfer` 静默、`closeConnect` / idle 清理）；本机无法编译 iOS，在结果里注明交给 `ios-compile.yml` CI 验证。
9. `npx nx test mobile-shared-features-pnote --runInBand` 全绿（原有 102 + 新增）；`tsc -p libs/mobile/shared/features/pnote/tsconfig.lib.json --noEmit` 无新增错误。

## 回退

改动只在 `session.ts`、`session.spec.ts`、Android/iOS `PNoteModule`，按文件单独 revert 即可；无数据/协议变更。native 与 JS 改动相互独立：仅 JS 改动能防误杀与红字，仅 native 改动能让残留不再误报。

## 执行结果（2026-12-18）

- JS `session.ts`：`handleTransferError` 只在 `pending.name === error.name` 时 reject + setState；`cancelPendingTransfer`/`failPendingTransfer` 统一调 `stopNativeTransfer`（try/catch `pnote.stopTransfer`）；watchdog 与用户 `cancelTransfer` 中的重复 `pnote.stopTransfer` 已删除。
- Android `PNoteModule.kt`：`cancelTransfer(message, notify)`、`startTransfer` 静默替换、`closeConnect`/`idleDisconnect` 静默清理、`stopTransfer` 在 `stopGetFile` 抛异常时仍 `cancelTransfer`。
- iOS `PNoteModule.swift`：同三处对齐（`cancelTransfer(message:notify:)`、`beginTransfer` 静默、`closeConnect`/idle 清理、`stopTransfer` 先 cancelTransfer 后 stopGetFile）。
- 测试：`session.spec.ts` 新增 7 条（6 条 RED 后转绿，1 条同名错误特征）；pnote 109/109、weknora 62/62、recordings 43/43；eslint 0 error、prettier 通过、`:pnote:compileReleaseKotlin` BUILD SUCCESSFUL、`expo export` 成功。
- 未验：iOS Swift 编译（本机无 Xcode，交给 `ios-compile.yml` CI）；真机 BLE 复测（需卡在手）。
