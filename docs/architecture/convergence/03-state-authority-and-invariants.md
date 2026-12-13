# 03. 状态单一事实源与已实证不变量清单

> **纪律**：本清单只写入**有当前仓库源码行号或已跑通复现回执支撑**的条款。任何最新提交（HarmonyOS `31606e5a1` / Core `f57a13dd`）都必须严格区分**表象补丁是否落地**与**底层结构根因是否闭合**：
> - **`LANDED_IN_HEAD`**：表象与根因均已在现役主干真实收口；
> - **`SURFACE_PATCHED / ROOT_OPEN`**：表象测试/复现已被局部补丁按平，但底层结构性根因仍在（或叠了新补丁债）；
> - **`CROSS_REPO_DIVERGED / OPEN`** / **`WORKAROUND_ONLY / ROOT_OPEN`** / **`PARTIALLY_LANDED / GATE_OPEN`**：跨端分叉未统一、靠绕行逻辑撑住或门禁仍缺口；
> - **`UNVERIFIED`**：存在线索但未拿齐完整证据，修复前须先核实。

---

## 一、全业务域状态单一事实源与三态恢复矩阵

| 业务域 | 唯一权威事实源 | 允许存在的 Host 磁盘状态 | 三态恢复规则（未发 Core / 已发未 ACK / Core 提交 Host 未完）与当前状态 |
| :--- | :--- | :--- | :--- |
| **阅读进度** | **Core SQLite**（`reading_progress_store.rs`，待 `ADR-A` 增补 `operationId` + 有界回执表） | **稳态无长久日志**（当前过渡期含 `ReadingProgressJournal.ts`） | 未发前才做 `latest` 去重；当前过渡态仍存 `corruptBlocked` 新债，按已拍板 **`ADR-A = A`** 在 `P1c` 补全 Core `operationId` 与 `operation.query` 后彻底退役 Host 进度状态机 |
| **书签** | **Core SQLite** | 短暂操作意图（`ReadingOperationIntents.ts`） | 通过 `bookmark.operation.query/settle` 按原操作身份查终态；严禁 `quarantine` 永久锁死或未核 `unlink`。 |
| **书架与分组** | **Core SQLite**（`bookshelf_store.rs` + `bookshelf_management_receipts.rs`） | `BookshelfManagementIntentStore.ts`（棘轮已列 5 个剩余旁路之一） | 已具 Core 幂等回执，后续按 Step 3 证明三态等价后收敛退场。 |
| **目录 / 章节正文缓存** | **Core SQLite**（`chapter_cache_store.rs` / `directory_revision.rs`） | 无（禁止 Host 维护第二份目录/正文权威） | 允许内存 LRU，严禁 `warm` 抢跑预投影覆写权威坐标。 |
| **离线缓存（正文/漫画）** | **Core 队列状态 + 租约 + Host 图片文件字节** | `SharedDownloadStorageGateway.ts` + `ReadingImageDiskCache` 图片文件 | Core 发租约 → Host 物化本地图片并显式返回完成/失败 → 回报 Core 结算；`31606e5a1` 已收口 `SharedDownloadStorageGateway` 批间崩恢复，严禁 `skipProjection` 假完成。 |
| **书源规则与订阅** | **Core SQLite**（`rules_mutation_receipts.rs` + `rule_subscription_update.rs`） | 无长久业务账本；仅删除书源时清理关联 Cookie 文件 | 遵循 `sourceVersion` 校验；停用书源（`source.update`）保留登录 Cookie，删除书源（`source.delete`）保留持久化 Cookie 清理恢复账本（`reader-source-cookie-cleanup-v1.json`）。 |
| **换源（正文 & 漫画）** | **Core 换源事务**（`source_switch_store.rs` / `manga_switch.rs`） | 极薄原操作查询记录（`SourceSwitchIntentStore.ts` / 漫画冷启动原操作 ID 查询） | 换源正典进度与漫画换源冷启动查询依赖原 `operationId`/序号对账，不可在无 Core 替代查询口前盲删。 |
| **阅读时长统计** | **Core SQLite**（`read_record_receipts.rs`） | 旧 Preferences `delta-outbox-v2`（待 P3 排空退场） | Core 已支持单库幂等累加，启动安全排空后在 `P3` 收敛 `ReadingRecordGateway.ts`。 |
| **WebDAV 凭据、配置与恢复锚点** | **Core 库内容 + Host `AssetStore` 凭据 + 两字段恢复锚点** | `WebDavCredentialStore`（凭据）+ `WebDavRestoreAnchor.ts`（`operationId` + `checksum`） | `WebDavRestoreAnchor.ts` 已拆出（**`LANDED_IN_HEAD`**）；但 `WebDavConfiguration.ts` 仍混有 `bookshelfViewMode` 等非 WebDAV 字段（**`OPEN`**，按 `ADR-C` 在 `P3` 尾项迁出）。 |
| **Cookies** | **Host `CookieSessionStore.ts`**（`AssetStore` 分片 + ArkWeb 镜像） | 分片加密存储 + ArkWeb 同步镜像 | 明确归 Host 所有（禁止跨 NAPI 拆建 `device_aux.db`）。 |
| **App / 阅读偏好** | **Host Preferences** | 目前分散于 `ratchet` 统计的 **12 个 `@ohos.data.preferences` 文件**（含 `app/` 下 6 个独立 `*Preferences.ts`） | 属 Host 本地 UI/设备偏好；`P3` 收拢重复文件与重置逻辑，不迁移进 Core。 |
| **整库本地备份与恢复（M4）** | **Core SQLite + 物理文件 SHA-256 校验** | `LocalRecoveryFile.ts` 恢复账本 | **严禁把 `MISSING` 当成整库物理回滚授权**；旧 Android journal 需兼容 `rollbackRequested`。详情见第三节。 |

---

## 二、Core ↔ Host 协议解码与防漂移契约

严格执行以下四条定法（不改造 `scripts/protocol-arkts-bindings.mjs` 运行时后端，不批量替换现有 23 个 Wire/Codec/Contract 中的 ~345 个辅助函数）：

1. **单边界解码规则**：新写和重构模块只在 Core 网关层（`*Gateway`）解码一次；**网关之上禁止出现 `JsonObject`**，一律消费 Core 生成 TS 类型。旧模块随所在域收敛逐步退出。
2. **三级运行时校验深度**：

| 级别 | 适用场景 | 校验要求 | 禁止项 |
| :--- | :--- | :--- | :--- |
| **1. 写入与身份** | 进度提交、书签、书架变更、进书、同步、M4 恢复、换源提交 | **必填字段、类型与书籍/源身份严格校验**，不符即 fail-closed 报错、绝不落盘 | 严禁只写 `import type` 或 `as Xxx` 跳过运行时校验 |
| **2. 只读投影** | 目录列表、章节窗口、搜索结果、设置读取 | 只校验页面实际消费字段与集合边界，容忍附加字段 | 严禁未消费字段导致整体读链路误拒 |
| **3. 非业务数据** | 诊断、遥测、统计事件 | 仅确认是合法对象即可 | — |

3. **防漂移机制（P1a 必做小任务）**：
   - 将 [Reader-Core/bindings/harmony/sdk/generated/](file:///Users/minliny/Developer/Reader/Reader-Core/bindings/harmony/sdk/generated/ReaderProtocolM1.ts) 纳入 [entry/vendor/core-harmony/sdk/generated/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/vendor/core-harmony/sdk/reader_core.ts)（当前缺失，vendor 中仅含 `reader_core.ts` 与 `smoke_report.ts`）；
   - 在 [scripts/lib/core-dependency-sync.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/lib/core-dependency-sync.mjs) 校验生成文件头部 schema SHA-256 指纹与 `core-dependency.json` / Core 产物一致，同步确认 ArkTS 对生成文件的 `.ts` 显式导入兼容。
4. **权威样例回归**：解码器沿用现有 `require*`/`optional*` 原语（产出类型改为生成类型），契约测试遵循工作区规范，一律使用 **Core 真实 RPC 派发输出**作为输入样例。

---

## 三、已实证缺陷因果链与当前状态登记表（双栏真相）

| 编号 | 缺陷 / 根因因果链 | 当前真实状态 | 表象补丁现状（最新提交 `31606e5a1` / `f57a13dd`） | 底层结构根因现状（含新增补丁债与源码锚点） | 架构处置（见 [ARCHITECTURE_PROPOSAL.md](./ARCHITECTURE_PROPOSAL.md)） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **INV-01** | **阅读进度卡死、派发前误标与崩溃恢复窗口** | **`SURFACE_PATCHED / ROOT_OPEN`** | `31606e5a1` 在 [ReadingSessionProgressOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts#L329-L462) 修了 `this.latest` 仅限未派发、`RETRY_CONFLICT` 放行、新增 `phase: 'prepared' \| 'dispatched'` 与 `chapterProgress` 回读比对，并附 `reading-progress-three-state.test.ts` | ① Core 普通进度仍缺 `operationId` 与可查终态回执；<br>② `onDispatch` 中 `void this.checkpoint()`（[L438-L442](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts#L438-L442)）不等待落盘，崩在发后落前仍读回 `prepared`；<br>③ [ReadingProgressJournal.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingProgressJournal.ts#L41-L89) 新引入 **`this.corruptBlocked = true` 永久锁死开关** | 已拍板 **`ADR-A = A`**：在 `P1c` 为 Core 补 `operationId` + 有界回执表，并在 `4C` 彻底删除 `ReadingProgressJournal`、`corruptBlocked` 与 550L 状态机 |
| **INV-02** | **Core R69 逐章清理推进全局漫画世代误杀全库租约** | **`SURFACE_PATCHED / ROOT_OPEN`** | Core `f57a13dd` 在 [manga_storage_policy.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-storage-sqlite/src/sqlite_backend/manga_storage_policy.rs#L181-L216) 新增 `clear_fence_for_target` 与 `chapter_cache_store.rs` 隔离回归 | `Chapter` 分支依赖 `json_extract(payload, '$.lease.chapter.*')` + `UNION` 过滤，本质仍为字符串字段补丁而非表结构化按书/章隔离 | 在 `P1c (Library48 Step 1)` 为租约表补索引列，结构化收口 |
| **INV-03** | **Core SQLite 写事务绕过 `with_layout_write` 世代检查** | **`SURFACE_PATCHED / ROOT_OPEN`** | Core `f57a13dd` 将 `manga_retention.rs`（L367/459）和 `chapter_cache_store.rs`（L74/140/277/421）迁入 `with_layout_write` | 除 `with_layout_write` 自身（`sqlite_backend.rs:771`）与 `tests.rs` 外，`sqlite_backend/` 下**仍有 28 个生产文件 / 83 处直接调用 `conn.transaction`**（`grep -rn "conn\.transaction" crates/reader-storage-sqlite/src/sqlite_backend* \| grep -v "_tests\.rs"`；窄正则 `let tx = conn\.transaction\(` 为 **26 文件 / 72 处**） | 在 `P1b` 独立做行为不变重构，以 Rust `LayoutWriteTx<'a>` 收口全库裸事务并写入门禁 |
| **INV-04** | **M4 `MISSING` 回滚授权与旧 Android journal 兼容** | **`CROSS_REPO_DIVERGED / OPEN`** | Android（[ReaderM4RestoreService.kt](file:///Users/minliny/Developer/Reader/.worktrees/rebuild-android-m4-20261202/app/src/main/kotlin/io/reader/rebuild/features/settings/ReaderM4RestoreService.kt#L274-L325)）与 iOS（[M4BackupService.swift](file:///Users/minliny/Developer/Reader/.worktrees/rebuild-ios-baseline-20261201/Sources/ReaderHost/M4BackupService.swift#L218-L255)）各有单端修复 | ① 两端修复均悬在未提交 dirty worktree；<br>② HarmonyOS [LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts#L405-L439) **仍无 live-DB 身份/写世代校验证明**（尽管 `readLibraryBackupIdentityAsync` 已在 `ReaderRuntimeOwner.ts:14` 导入） | 在 `P1a` 合入双端 WT 并将 live-DB 写世代校验证明补齐到 HarmonyOS |
| **INV-05** | **Exact47 452 对象指纹锁死 vs 触发器、v2 首次封存与旧坐标迁移** | **`WORKAROUND_ONLY / ROOT_OPEN`** | Core `f57a13dd` 在 [visibility.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-runtime-remote/src/remote/remote_content_positions/visibility.rs#L24-L554) 与 [plan_publish.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-runtime-remote/src/remote/remote_content_positions/plan_publish.rs#L555-L585) 补入 `visible_v1`、`commit_remote_chapter_positions_owned_with_generation` | Exact47 **452 对象**指纹锁（[compatibility.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-storage-sqlite/src/sqlite_backend/compatibility.rs#L98)）未解除；当前靠约 200 行事务外重算/重发投影绕行，状态链更脆 | 已拍板 **`ADR-B = A`**：`P1c` 分两步演进至 `Library48`（先增量表再触发器语义），上线前验证旧 v47 遇 v48 安全拒开 |
| **INV-06** | **WebP 消费语义对齐 & 三端联合 pin 门禁** | **`PARTIALLY_LANDED / GATE_OPEN`** | Core `da00b16a` 在 [manga_inspect.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-runtime-remote/src/remote/manga_inspect.rs#L139-L149) 为静态 WebP 输出 `fullFrame`，已对齐 HarmonyOS/Android/iOS | ① [check-baseline-pins.mjs](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs) **漏检 `.worktrees/rebuild-android-*` 且不校验消费语义**；<br>② iOS 构建结果 `da00b16a` 悬在 dirty WT；<br>③ HarmonyOS `entry/vendor/core-harmony/sdk/generated/` 仍未纳入 | 第一优先级补全 `sdk/generated/` vendor 指纹同步与三端联合 pin/语义门禁 |
| **INV-07** | **ReadingOfflineGateway 图片物化静默假完成 (`skipProjection`)** | **`LANDED_IN_HEAD`** | [ReadingOfflineGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts#L510-L560) 已清除 `skipProjection` 并显式上报 `completed`/`failed`，配套 `stage2a-durability-regressions.test.ts` | 本条已在当前主干闭环，作为永久回归边界锁死 | 永久保留 |
| **INV-08** | **阅读会话控制器互调网、销毁顺序与四种翻页模式结算** | **`SURFACE_PATCHED / ROOT_OPEN`** | `31606e5a1` 在 [ReaderChapterSessionController.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets#L425-L485) 新增 `retireReadingSession(false)`、`completeDirectTurn()`，在 [ReaderPageChromeAndContinuousController.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets#L99-L128) 新增 2 个布尔旗标 | [ReadingSessionContext.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReadingSessionContext.ets#L37-L49) 形成的 **630 处 `this.ctx.controllers.*` 运行时互调一处未减**，且新补丁又叠了 `closeGatewayNow` / `continuousUserInteractionActive` / `continuousBoundaryTurnPending` 隐式状态位 | 按第四章五组件目标架构拆解为单向协调器与统一三时点结算口 |
