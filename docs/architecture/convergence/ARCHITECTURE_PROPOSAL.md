# Reader 总体架构梳理与目标架构方案

> **文档定位**：本文件先于任何重构执行步骤，完整交代 **现状架构与三大总根因拓扑（As-Is）**、**Core 与跨端基础架构（To-Be）**、**HarmonyOS 应用壳与平台宿主架构（To-Be）**、**阅读域五组件目标架构与核心接口（To-Be）**，以及需要决策的 **4 项架构决议（ADR-A～ADR-D）**。  
> **配套输入约束附录**：[01-asset-classification-and-boundaries.md](./01-asset-classification-and-boundaries.md)（100% 目录盘点）、[02-device-adaptation-preservation-checklist.md](./02-device-adaptation-preservation-checklist.md)（真机行为保留清单）、[03-state-authority-and-invariants.md](./03-state-authority-and-invariants.md)（状态事实源与根因现状真相）。  
> **核实基线**：`Reader-for-HarmonyOS` `refactor/subtractive-wave2` @ `e4909d38e`（689 ETS/TS 文件 / 162,115 行 + 生产 C++ 4,651 行 = **166,766 行**）；`Reader-Core` `refactor/subtractive-wave1` @ `da00b16a`；Android 重建 `.worktrees/rebuild-android-m4-20261202` @ `ab24d884`；iOS 重建 `.worktrees/rebuild-ios-baseline-20261201` @ `87e4819`。

---

## 一、现状架构全貌与三条总根因拓扑（As-Is）

### 1.1 全链路现状拓扑图

```mermaid
flowchart LR
  subgraph CORE["Reader-Core (da00b16a)"]
    SQLITE["SqliteStorage\nwith_layout_write + 28生产文件/83处裸conn.transaction"]
    EXACT47["Exact47 452对象指纹锁\nvisibility/plan_publish 约200行绕行"]
    PROG_RPC["reading.progress.update\n有progressRevision无operationId终态回执"]
  end

  subgraph BOUNDARY["跨边界与跨端治理"]
    NAPI["NAPI 裸 JsonObject\nvendor缺失 sdk/generated/"]
    PINS["check-baseline-pins.mjs\n仅校验 UI/Harmony/iOS 漏掉 Android WT"]
  end

  subgraph HM_HOST["HarmonyOS 宿主与胶水层 (166,766L)"]
    GOD["ReaderRuntimeOwner (1,129L / 48 imports)\n+ 8个可变static文件 + 12个Preferences文件"]
    GLUE["app/composition (39f/5,147L)\n+ app/services (27f 垫片) + 23个Wire/Codec"]
    BYPASS["Host 旁路状态机与锁死开关\nProgressJournal(新增corruptBlocked) / OperationIntents"]
    LOCALREC["LocalRecoveryGateway (847L)\n物理回滚缺 live-DB 身份/写世代校验"]
    NET["HttpExecuteHost (1,206L)\nrcp + @ohos.net.http 双栈 (6类绕过) + DNS锁"]
  end

  subgraph HM_READ["HarmonyOS 阅读域 (68,761L)"]
    LIFECYCLE["ReadingEntryLifecycle (2,473L)\nLocal/Remote双轨 + 首帧快照预热"]
    MESH["7个阅读控制器\n0静态import 但通过Context互调 630 次"]
    CTRL["ReaderControlPanelHost (1,781L)\n+ ReaderControlLayout (1,513L 手算Figma坐标)"]
  end

  SQLITE --> NAPI
  EXACT47 --> NAPI
  PROG_RPC --> NAPI
  NAPI --> GOD
  GOD --> GLUE
  GLUE --> LIFECYCLE
  LIFECYCLE --> MESH
  MESH --> CTRL
  GOD --> BYPASS
  GOD --> LOCALREC
  GOD --> NET
```

### 1.2 三条总根因与“补丁越叠越脆”真相

| 总根因 | 当前结构性病灶（源码实测） | 最近提交（`f57a13dd` / `31606e5a1`）的真实效果 |
| :--- | :--- | :--- |
| **总根因 1（Core 侧）：写入权威、操作回执与 Schema 演进半成品化** | ① 除 `with_layout_write` 与 `tests.rs` 外，`sqlite_backend/` 仍有 **28 个生产文件 / 83 处**直接调用裸 `conn.transaction`（统计命令：`grep -rn "conn\.transaction" crates/reader-storage-sqlite/src/sqlite_backend* \| grep -v "_tests\.rs"` 并剔除 `sqlite_backend.rs:771` 与 `tests.rs`；若收窄为 `let tx = conn\.transaction\(` 则为 **26 文件 / 72 处**）；`clear_fence_for_target` 依赖 `json_extract(payload, ...)` 字符串匹配租约；<br>② 普通阅读进度只有状态版本 `progressRevision`，无操作身份 `operationId` 与可查终态；<br>③ [compatibility.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-storage-sqlite/src/sqlite_backend/compatibility.rs#L98) 用 Exact47 **452 对象**精确指纹把旧触发器语义锁死。 | `f57a13dd` 把 2 个模块迁进 `with_layout_write`、给 R69 加了局部清理，并在 `visibility.rs`/`plan_publish.rs` 新增 ~200 行 `visible_v1` / `commit_remote_chapter_positions_owned_with_generation` 绕行 Exact47。**表象测试过了，但裸事务缺口、无操作回执与 Schema 锁死仍在。** |
| **总根因 2（HarmonyOS 侧）：同进程分布式过度设计 + 用局部补丁掩盖断裂** | ① 在同进程 SQLite 上自建 Host 日志/快照/证据状态机，[ReadingSessionProgressOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts#L438-L442) 的 `onDispatch` 靠不等待的 `void this.checkpoint()` 落盘（崩溃仍留 `prepared` 窗口）；<br>② 阅读域 7 个控制器通过 [ReadingSessionContext.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReadingSessionContext.ets#L37-L49) 在运行时形成 **630 处 `this.ctx.controllers.*` 互调**；<br>③ 绕过 ArkUI 声明式布局，用 1,513 行 TS 手算 Figma 坐标与动画采样。 | `31606e5a1`（70 文件 `+2,553 / -246` 行）打平了进度 `latest` 卡死、`completeDirectTurn()` 与延时 `closeGateway()` 等表面故障，**但同时新引入了 [ReadingProgressJournal.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingProgressJournal.ts#L41-L89) 的 `corruptBlocked = true` 永久锁死，以及 `closeGatewayNow` / `continuousUserInteractionActive` / `continuousBoundaryTurnPending` 等新布尔标志位。** |
| **总根因 3（跨仓治理侧）：三端分叉与协议/门禁脱节** | ① M4 `MISSING`/物理回滚修复各自悬在 Android（[ReaderM4RestoreService.kt](file:///Users/minliny/Developer/Reader/.worktrees/rebuild-android-m4-20261202/app/src/main/kotlin/io/reader/rebuild/features/settings/ReaderM4RestoreService.kt)）与 iOS（[M4BackupService.swift](file:///Users/minliny/Developer/Reader/.worktrees/rebuild-ios-baseline-20261201/Sources/ReaderHost/M4BackupService.swift)）未提交 dirty worktree；HarmonyOS [LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts#L405-L439) 虽已在 [ReaderRuntimeOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderRuntimeOwner.ts#L14) 引入 `readLibraryBackupIdentityAsync`，回滚路径仍未校验 live-DB 写世代；<br>② HarmonyOS `entry/vendor/core-harmony/` 仍未纳入 `sdk/generated/`；<br>③ [check-baseline-pins.mjs](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs) 漏掉 `.worktrees/rebuild-android-*` 与三端消费语义一致校验。 | Core `da00b16a` 已把静态 WebP 改为 `fullFrame`，但**三端尚未收敛到统一基线**，跨端分叉仍在持续放大维护成本。 |

---

## 二、Core 与跨端基础架构方案（To-Be，治总根因 1 & 3）

### 2.1 Core 存储写权威与租约作用域架构（Rust 类型级强制）

```text
  [ Business Repository / Store APIs ]
                 │  (编译期只能拿到 LayoutWriteTx<'a>，无法直接拿到裸 &mut Connection)
                 ▼
  [ SqliteStorage::with_layout_write(|tx: &LayoutWriteTx| ...) ]
                 │  1. IMMEDIATE 事务
                 │  2. 强制执行 assert_write_nonce_current(&tx)（阻断过期还原写者）
                 ▼
  [ 私有连接与启动/迁移白名单（仅限 sqlite_backend.rs 建库/迁移/restore_apply） ]
```

- **结构性关闭裸事务**：盘点并收敛 `sqlite_backend/*` 剩余 **28 个生产文件 / 83 处**直接 `conn.transaction()` 调用：
  - 普通业务写一律收归 `with_layout_write`（或接收显式 `LayoutWriteTx<'_>` 引用），使“漏掉写者世代检查”在 Rust 编译期不可表达；
  - 本身属于带条件发布锁或已持恢复事务的入口（如部分 `source_switch_store`、`reader_ui_import_store`、`restore_apply`），显式签认为专用发布守卫类型（例如 `PublicationWriteTx<'_>`），与裸连接彻底隔离；
  - 纯只读查询不再开启写事务或统一走读连接池守卫 `ReadConnGuard`。
- **租约隔离结构化**：替代 `manga_storage_policy.rs:clear_fence_for_target` 里靠 `json_extract(payload, ...)` + `UNION` 的补丁式匹配，为租约表建立显式索引列 `(source_id, book_id, chapter_index)`（关联 `ADR-B` Schema 演进），从表结构上实现按书/按章作用域隔离。

### 2.2 高频写的操作身份与终态回执架构（决策点 `ADR-A`）

**核心辨析**：Core 的 `progressRevision` 回答的是“*当前库里的位置从我读取后有没有被别人改过*”，它不能证明“*上一次超时的 `reading.progress.update` 到底有没有成功写入过*”。只要 Core 普通进度缺少操作身份，Host 就不得不靠“预落盘 journal + `corruptBlocked` + 读回猜坐标”兜底。

| 选型 | 架构形态 | 优点 | 代价 |
| :--- | :--- | :--- | :--- |
| **方案 A（推荐）：Core 补普通进度 `operationId` + 有界回执表** | 为 `reading.progress.update` 增加可选 `operationId`（对齐换源/书签 `operation.query` 语义），同事务提交行写入与轻量回执 ring-buffer，提供 `reading.progress.operation.query`；Host 在崩溃后仅向 Core 查询原 `operationId` 终态 | **彻底拔掉 Host 端 550L 重试猜坐标状态机、`ReadingProgressJournal`、`corruptBlocked` 锁死及 `void checkpoint()` 竞态**；三端共用一套精确回执模型 | Core 需扩一次 M2 协议字段 + 有界回执存储（关联 ADR-B 表结构或兼容存储） |
| **方案 B（折中）：保留 CAS-only Core，收窄 Host 单槽检查点** | Core 不改协议，仅要求 Host `ReadingProgressJournal` 移除 `corruptBlocked` 永久锁死（损坏归档降级而非拒读），把写盘前确认与 CAS 冲突收窄为单一薄状态机，允许在有确认回读或 CAS 推进时安全清槽 | 零 Core Schema 改动 | Host 侧仍必须永久保留本地检查点与 `onDispatch` 落盘窗口容错 |

### 2.3 三端统一的 M4 本地恢复与物理回滚授权架构

三端必须强制收口到同一套 M4 状态机合同（消除 HarmonyOS 缺少 live-DB 守卫、Android/iOS 修复悬在 dirty WT 的割裂现状）：

1. **`MISSING` 语义统一**：`library.package/resource.restore.status` 返回 `MISSING` 仅表示“当前 SQL 读快照未命中该 `operationId` 对应回执”，**绝不授予自动整库物理回滚权限**；只能进入受控的“未决检查/用户显式确认回滚”分支。
2. **显式物理回滚绑定 Live-DB 证明**：三端在触发物理恢复 `runtime.storage.backup.restore` 之前，必须先获取当前库身份（`databaseIdentity`、`libraryId`、`writerInstanceId`、`writeGeneration` —— iOS `M4LiveDatabaseProof` 已实现，HarmonyOS [ReaderRuntimeOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderRuntimeOwner.ts#L14) 也已导入 NAPI 口 `readLibraryBackupIdentityAsync`，只需在 [LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts#L405-L439) 补齐校验并在恢复前比对写世代未漂移）。
3. **历史 Journal 兼容排空**：Android/iOS/HarmonyOS 统一收敛遗留 `rollbackRequested` journal 的启动排空与清理语义，并将 Android/iOS dirty worktree 中已验证改动尽快合入基线。

### 2.4 Exact47 之后的 Schema 演进架构（决策点 `ADR-B`）

| 选型 | 架构形态 | 优点 | 代价 |
| :--- | :--- | :--- | :--- |
| **方案 A（推荐）：显式演进至 `Library48` 双布局准入** | 在 [compatibility.rs](file:///Users/minliny/Developer/Reader/Reader-Core/crates/reader-storage-sqlite/src/sqlite_backend/compatibility.rs) 保留 Exact47（452 对象）老库升级准入的同时，定义显式 `Library48` 布局指纹，一并解决：① 修正触发器与未封存章首次封存投影语义；② 为 R69 租约表与进度操作回执建结构化索引列；废弃业务层的 `visible_v1` 临时绕行 | 从根源解除 Exact47 锁死，消除 200 行运行时绕行补丁并释放 Core Schema 正常演进能力 | 需同步验证 `Exact47 -> Library48` 保数据无损迁移测试及三端开库兼容 |
| **方案 B：永久冻结 Exact47 DDL（452 对象不可变）** | 不升版布局，将 `f57a13dd` 在 `visibility.rs` / `plan_publish.rs` 新增的授权写后重发投影作为长期机制，仅补齐未封存本地章边界回归 | 零 Schema 迁移风险 | 无法新增表/索引列；R69 只能继续用 `json_extract` 匹配；`ADR-A` 若选方案 A 也会受限 |

### 2.5 Core ↔ Host 协议与三端联合门禁架构

- **协议生成与单边界三级解码**：
  1. 把 [Reader-Core/bindings/harmony/sdk/generated/](file:///Users/minliny/Developer/Reader/Reader-Core/bindings/harmony/sdk/generated/ReaderProtocolM1.ts) 同步进 `entry/vendor/core-harmony/sdk/generated/`，并在 [core-dependency-sync.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/lib/core-dependency-sync.mjs) 强校验文件头 schema SHA-256 指纹（同步期拦截错位）；
  2. 新写和重构模块只在 `*Gateway` 边界解码一次（延续现有 `require*`/`optional*` 原语，产出生成类型），**网关之上禁止出现 `JsonObject`**；按 **写入与身份（严格全检、fail-closed）/ 只读投影（仅检消费字段、容忍多余）/ 非业务（对象校验）** 三级深度落地，并用 **Core 真实 RPC 派发输出**做回归测试；
  3. **不重改 `protocol-arkts-bindings.mjs` 输出运行时解码器**，**不批量重写现存 ~345 个旧辅助函数**（随域收敛自然退场）。
- **三端联合门禁升级**：扩展 [check-baseline-pins.mjs](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs)，将 `.worktrees/rebuild-android-*` 纳入强制校验与 iOS、HarmonyOS 同列，并校对跨仓图像分配等级等消费者语义契约（如 WebP `fullFrame`）。

---

## 三、HarmonyOS 客户端总体架构方案（To-Be 应用壳、平台与通用域）

### 3.1 To-Be 五层单向组件架构图

```mermaid
flowchart TD
  UI["Thin ui/ 组件与令牌层\n纯 @Component / Token / HDS 材质 / IME 焦点 / 无障碍热区\n(零业务规格, 零生产 QA 布局审计)"]
  FEAT_UI["各 Feature 声明式 ArkUI 视图\n(直连领域协调器，禁止直传 JsonObject)"]
  READING["阅读域五组件\nSessionCoordinator / LayoutEngine / TurnStage / ControlOverlay / Directory+TTS"]
  APP["AppScope 显式作用域根\nCoreRuntimeHost + PlatformHostBundle + AppPreferencesRegistry\n(消灭 static 全局可变单例与 app/services, app/composition 传话筒)"]
  DOMAIN["波二已收敛业务 Gateways & Coordinators\nbookshelf / source / search / downloads / manga / settings / sync"]
  PLAT["Platform Hosts (A类真资产)\nNetwork(rcp/兜底) | Cookie | ImageCache | TTS/AVSession | Window&Interaction | Backup | C++ BookTurn"]
  VENDOR["Core Vendor (@reader/core-harmony + sdk/generated + SHA-256 指纹)"]

  FEAT_UI --> UI
  FEAT_UI --> DOMAIN
  FEAT_UI --> READING
  READING --> DOMAIN
  READING --> PLAT
  DOMAIN --> VENDOR
  DOMAIN --> PLAT
  APP --> DOMAIN
  APP --> READING
  APP --> PLAT
  APP --> VENDOR
  PLAT --> VENDOR
```

### 3.2 `AppScope` 显式作用域根（拆解 `ReaderRuntimeOwner` 1,129L God Object）

当前 [ReaderRuntimeOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderRuntimeOwner.ts)（1,129L / 48 imports）混杂了 NAPI 启动、旧快照迁移、HTTP 诊断收集、图资管理、导入清理和全局访问器注册，外加棘轮统计的 **8 个可变 `static` 文件**与 **12 个独立 `@ohos.data.preferences` 文件**。目标架构将其拆成 3 个显式生命周期清晰的根对象，全部由 [EntryAbility.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/entryability/EntryAbility.ets) 创建并持有：

1. **`CoreRuntimeHost`**：封装 `@reader/core-harmony` NAPI 运行时启停、串口请求调度（`BookRequestScheduler`）及核心能力探测。
2. **`PlatformHostBundle`**：统一挂载并管理生命周期顺序：`NetworkHost`、`CookieSessionStore`、`ReadingImageDiskCache`、`TtsHostRouter`（AVSession + 焦点租约）、`WindowAndInteractionHost`（收编 [ReaderWindowCoordinator.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderWindowCoordinator.ts) 1,168L 与握姿/智感手势）、`BackupMigrationHost`、`CustomFontHost`。
3. **`AppPreferencesRegistry`**：将散落 `app/` 下的 6 个微偏好文件（`ReaderAppearance` / `ControlPlacement` / `NavigationAppearance` / `SmartGesture` / `SystemMigration` / `TtsPrivacy`）按作用域收口为单一注册入口。

**应用级生命周期状态机**：`ColdStart → CoreAdmission（失败进 pages/ReaderStartupRecovery.ets）→ ActiveForeground ↔ Background（保留态 / TTS 长时会话 / 接续快照）→ Teardown（停交互 → 刷写偏好 → 释图资与 XComponent → 关闭 Core）`。

### 3.3 路由、已收敛业务域与 HarmonyOS 独有业务边界

- **路由直连（撤掉中间垫片）**：页面（`pages/` + 主标签壳）直接通过 `AppScope` 获取对应域协调器，撤销 `app/services/`（27 文件）和 `app/composition/`（39 文件 / 5,147L）手写 Port 工厂；仅保留受控的 `ReaderProductScope.ts` → `ReaderPublicFixtureScope.ts` 作为同包远程 VM 旅程开关。
- **Wave 2 已收敛域边界冻结**：`bookshelf`、`source`、`search`、`downloads`、`manga`、`settings`、`discover`（`l0` 冻结）保持现有协调器结构；后续仅处理 M4 物理回滚统一守卫（[LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts)）、移出 [SourceWire.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/source/application/SourceWire.ts#L38-L51) 硬编码测试夹具，并在触碰时切向 `sdk/generated/`。
- **HarmonyOS 独有域边界**：
  - `features/sync/`：已拆出两字段 `WebDavRestoreAnchor.ts`，后续从 [WebDavConfiguration.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/sync/application/WebDavConfiguration.ts) 迁出 `bookshelfViewMode`，实现“纯凭据 + 纯恢复锚点 + 纯业务网关”；“WebDAV 同步”与“分块库备份”是否合并按 `ADR-C` 定夺。
  - `RulesManagementGateway`（替换/字典/TXT 目录规则）、`ReaderCustomFontHost`、`backup/`（`ReaderBackupExtensionAbility`）与 `ReaderAtomicSnapshotFile` 各自维持独立宿主边界，不与 Core/通用 `ui/` 耦合。
- **平台层与 `ui/` 边界**：
  - 网络 `HttpExecuteHost` 对外只暴露单一请求接口；在真机实证全部 6 类 `@ohos.net.http` 绕过条件（[HttpExecuteHost.ts#L830-L855](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/HttpExecuteHost.ts#L830-L855)）均可由 API 23 `rcp` 无损承接前，双栈调度逻辑作为平台宿主内部实现封装保护；
  - `ui/` 只保留纯 `@Component` 控件（保留 `ReaderSearchField` 的 IME 焦点恢复与 `ReaderActionAccessibility` 44vp 热区）、主题令牌与 `ReaderSurfaceMaterial` HDS 材质策略；剥离 [LayoutInvariantNativeAudit.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/ui/layout/LayoutInvariantNativeAudit.ts) 等生产期 QA 布局审计引擎（同步更新 `scripts/ci/run-impact-checks.mjs`）和 `ReaderSurfaceSpecs.ets` 中的具体业务弹窗规格。

---

## 四、阅读域目标架构与核心接口设计（To-Be 核心重头戏）

### 4.1 现状问题与五组件单向架构图

当前阅读域 68,761 行臃肿与故障频发的核心，不是功能复杂度，而是 **Service Locator 伪装下的 630 处双向互调网**（`this.ctx.controllers.*`）+ `ReadingEntryLifecycle`（2,473L）中 Local/Remote 双轨复制 + `ReaderControlLayout`（1,513L）手算坐标。目标架构将其收束为 **5 个单向协作组件 + 复用 A 类底层原语**：

```mermaid
flowchart TD
  PAGE["ReadingPageShell\n(生命周期入口 / 窗口断点 / 键盘与返回拦截)"]
  DIR["5a. ReadingDirectoryModule\n(DirectoryView + BookmarkCoordinator)"]
  CTRL["4. ReadingControlOverlay\n(纯声明式 ArkUI 控制面板，仅订阅快照与发意图)"]
  TTS["5b. ReadingTtsController\n(外挂事件订阅，驱动 platform/tts 与隐私门禁)"]
  SESS["1. ReadingSessionCoordinator\n(唯一会话状态机: 进书/章节窗/进度合并与回执/确定性销毁)"]
  LAYOUT["2. ReadingLayoutEngine\n(无副作用分页引擎: 章内容+视口/排版 -> PhysicalReadingPage)"]
  STAGE["3. ReadingTurnStage\n(BookTurn C++ / Flat / Continuous / None + AutoPage 统一舞台)"]
  PRIM["保留 A 类底座\nReaderNativeParagraph | cpp/bookturn | ReadingImageDiskCache | Core Gateway"]

  PAGE --> SESS
  PAGE --> CTRL
  PAGE --> DIR
  PAGE --> TTS
  SESS -- "subscribe 只读快照 (含 loading/ready/error 与结算态)" --> CTRL
  SESS -- "subscribe 只读快照" --> PAGE
  SESS -- "subscribe 只读快照 / AutoPage 与进书态" --> STAGE
  CTRL -- "ReadingControlIntent 回调" --> SESS
  CTRL -- "朗读控制意图" --> TTS
  DIR -- "目录跳转/书签请求" --> SESS
  TTS -- "getChapterSpeechText / 语段游标同步" --> SESS
  SESS -- "章节内容与视口参数" --> LAYOUT
  LAYOUT -- "PhysicalReadingPage[]" --> STAGE
  STAGE -- "TurnStageHostSink (帧呈现/停稳/取消/跨章取页)" --> SESS
  SESS --> PRIM
  LAYOUT --> PRIM
  STAGE --> PRIM
```

> **架构铁律**：彻底废弃 `ReadingSessionContext.controllers` 这种任意互调的同伴服务定位器；组件间交互收口为**明确单向接口**：页面/UI/舞台/AutoPage 通过 `ReadingSessionCoordinator.subscribe(...)` **唯一通道**观察会话加载态、失败态与进度结算终态；舞台仅通过 `TurnStageHostSink` 向协调器上报帧事件或请求相邻章页面；TTS 独立通过协调器读取语段正文并把语音跨章推进并入同一进度写入通道。

### 4.2 五大核心组件职责与 To-Be 目标接口草图

> 注：以下接口为 **To-Be 目标架构契约设计**，用于统一新域与收敛改造边界（非当前磁盘已存在符号）。

#### 4.2.0 阅读域外部依赖隔离口：`ReadingHostDeps`（`ADR-D` 补充——打破 P2/P3 顺序死锁）

当前 `features/reading/` 共有 **50 个文件**直接导入了 `app/` 下 **45 个模块**与 `platform/` 下 **14 个模块**。若不先切出外部依赖边界，4C 新阅读壳就只能继续硬编码依赖 `ReaderRuntimeOwner`（1,129L）和 `app/composition/`（5,147L），导致 P3 拆壳时阅读域全部返工；反之若先重做全 `AppScope`，又陷入“给即将删掉的 6.88 万行旧阅读写适配”的白工。

解法是在 **4C 动手前**，先在 `features/reading/` 边界定义一组现实覆盖全依赖面的 **9 个窄子端口（约数百行 `ReadingHostDeps`）**，先用薄适配器挂在现有 `app/` / `platform/` 上；后续 P3 无论怎么重构或保持现状，阅读核心代码**零返工**：

| 子端口 | 覆盖的阅读域真实外部依赖（对应现存引用模块） |
| :--- | :--- |
| 1. `core` | Core RPC 请求调度、能力探测与目录/章节/书签/换源命令通道 |
| 2. `images` | 正文与漫画图片加载、磁盘缓存与内存裁剪（`notifyReaderMemoryTrim`） |
| 3. `windowAndInteraction` | 窗口度量、系统栏写确认、折叠屏/接续状态、握姿与智感手势事件 |
| 4. `preferences` | 阅读排版、控制岛布局、导航外观与智能手势偏好读写 |
| 5. `theme` | 日夜/护眼主题方案解析与背景材质策略 |
| 6. `fonts` | 自定义字体列表查询与字体文件注册/加载 |
| 7. `tts` | 音频播控宿主路由、`AVSession`/焦点租约与 TTS 隐私授权状态 |
| 8. `brightness` | 屏幕亮度读写宿主 |
| 9. `shareAndRecords` | 系统分享/导图文件保存与阅读时长网关宿主 |

#### 组件 1：`ReadingSessionCoordinator`（替代 `ReadingEntryLifecycle` + `ReadingSessionGateway` 冗余轨 + 7 控制器协调）
- **职责**：合并 Local（TXT/EPUB）与 Remote（在线书）的平行会话模型；直采 Core 单库事实与受控内存预取窗（**注意：移除 `ReaderOrdinaryFirstPagePersistence` 首帧磁盘快照前，必须先拿到低端机冷启动首帧延迟实测证据，确认达标后再删**）；持有完整的加载态/失败态、异步 `dispose()` 防重入序列化锁，以及单向进书/切章/换源/进度合并与销毁生命周期。
- **目标接口草图**：
```typescript
// To-Be Target Architecture Contract (features/reading)
export type ReadingSessionPhase = 'idle' | 'loading' | 'ready' | 'error' | 'disposing' | 'disposed';

export type ProgressSettlementOutcome =
  | { readonly kind: 'committed'; readonly operationId: string; readonly committedRevision: string }
  | { readonly kind: 'superseded'; readonly operationId: string; readonly supersededBy: string }
  | { readonly kind: 'unknown'; readonly operationId: string; readonly pendingQuery: true };

export interface ReadingSessionSnapshot {
  readonly sessionInstanceId: number;
  readonly phase: ReadingSessionPhase;
  readonly error?: ReadingSessionError; // phase === 'error' 时展示重试/恢复页
  readonly openTarget?: ReadingOpenTarget;
  readonly activeAnchor?: ReadingAnchor;
  readonly currentPagination?: ChapterPaginationResult;
  readonly lastSettlement?: ProgressSettlementOutcome;
}

export interface ReadingSessionCoordinator {
  readonly snapshot: Readonly<ReadingSessionSnapshot>;

  /** 供 ArkUI 页面、控制面板、Stage 与 TTS 订阅唯一状态快照 */
  subscribe(listener: (snapshot: Readonly<ReadingSessionSnapshot>) => void): () => void;

  /** 若上一实例 dispose() 尚未结束，按同一 surface/bookId 串行排队，防快速退后再进竞态 */
  openSession(input: ReadingOpenTarget): Promise<void>;
  navigateToAnchor(anchor: ReadingAnchor, origin: 'directory' | 'bookmark' | 'sourceSwitch'): Promise<void>;
  updateTypographyOrViewport(metrics: ReadingViewportAndTypography): Promise<void>;
  requestPrefetchWindow(centerChapterIndex: number): void;

  /** 供 ReadingTtsController 读取目标章正文语段（不穿过 TurnStage） */
  getChapterSpeechText(chapterIndex: number): Promise<ReadingSpeechChapterText | undefined>;

  /** 确定性销毁：停 AutoPage/TTS/TurnStage -> 释放图片原生资源 -> 关闭 Gateway（异步幂等，可被下次 openSession 等待） */
  dispose(): Promise<void>;
}
```

#### 组件 2：`ReadingLayoutEngine`（复用 `ReaderNativeParagraph` / `ReaderReadingMeasurementNative`）
- **职责**：只做纯测量、物理分页与“文本标量 ↔ 页码”双向映射；不持有网络、进度写入、控制面板状态或翻页动画。
- **目标接口草图**：
```typescript
// To-Be Target Architecture Contract (features/reading)
export interface ReadingLayoutEngine {
  paginateChapter(
    chapter: ReadingChapterDocument,
    viewport: ReadingViewportMetrics,
    typography: ReadingTypographySpec,
  ): Promise<ChapterPaginationResult>;

  resolveAnchorToPage(pagination: ChapterPaginationResult, scalarOffset: number): number;
  resolvePageToAnchor(pagination: ChapterPaginationResult, pageIndex: number): ReadingAnchor;
  disposeChapterCache(chapterIndex?: number): void;
}
```

#### 组件 3：`ReadingTurnStage` 与方向拆分后的 `TurnStageHostSink`（收敛四种翻页模式 + AutoPage）
- **职责**：将翻页模式显式区分为**分页契约（`bookTurn | flat | none`）**与**连续滚屏契约（`continuous`）**；舞台本身只通过单向接口 `TurnStageHostSink` 向协调器上报**帧呈现 / 滚屏停稳 / 取消回弹**与**跨章要页请求**，不再把协调器回执混进同一个回调接口。**AutoPage 直接跟随 `onNativeFramePresented` 节拍推进下一拍，绝不被磁盘落盘或网络回执阻塞。**
- **目标接口草图**：
```typescript
// To-Be Target Architecture Contract (features/reading)
export interface TurnPresentationEvent {
  readonly turnOperationId: string;
  readonly targetChapterIndex: number;
  readonly targetScalarOffset: number;
  readonly targetChapterProgress: number;
  readonly trigger: 'gesture' | 'tap' | 'autopage' | 'scrollStop';
}

/** 方向 1：由 ReadingSessionCoordinator 实现，专供 TurnStage 上报物理帧事件与跨章要页 */
export interface TurnStageHostSink {
  /** 时点 1：分页动画到达目标页（或连续滚屏停止后），驱动显示进度更新、AutoPage 下一拍及异步合并落盘 */
  onNativeFramePresented(event: TurnPresentationEvent): void;
  /** 时点 2：手势取消或实例失效，安全回弹、不写 Core */
  onTurnCancelled(turnOperationId: string, reason: 'gestureCancel' | 'superseded' | 'sessionDisposed'): void;
  /** 跨章翻页通道：舞台在接近章首/章尾或连续滚屏临近边界时按需向协调器索取相邻章分页结果 */
  requestAdjacentChapter(direction: 'prev' | 'next'): Promise<ChapterPaginationResult | undefined>;
}

/** 方向 2：舞台统一控制面（按分页型 vs 连续滚屏型清晰区分，不为连续模式硬造 stepNext） */
export interface ReadingTurnStage {
  setMode(mode: 'bookTurn' | 'flat' | 'continuous' | 'none'): void;
  bindChapterPages(chapterIndex: number, pagination: ChapterPaginationResult, initialPageIndex: number): void;
  /** 分页模式动作（bookTurn | flat | none） */
  stepPagedNext?(trigger: 'tap' | 'autopage' | 'shortcut'): string;
  stepPagedPrevious?(trigger: 'tap' | 'shortcut'): string;
  /** 连续滚屏模式动作（continuous） */
  scrollByViewport?(direction: 'next' | 'prev', trigger: 'tap' | 'autopage' | 'shortcut'): string;
  retireAndRelease(): Promise<void>; // 销毁前停滚动/AutoPage/BookTurn XComponent 并完成最后一笔拦截
}
```

#### 组件 4：`ReadingControlOverlay`（替代 `ReaderControlPanelHost` + `ReaderControlLayout` 15k 行）
- **职责**：纯声明式 ArkUI 控制面板与设置页签，使用原生 Flex/Column、ArkUI Sheet 与系统动效；**零绝对小数坐标常量，零 TS 帧插值引擎**；保留全部真功能（亮度/排版/字体/主题/TTS/AutoPage/替换规则入口/章节滑块）及清单 `02` 的 HDS 材质与热区约束。
- **目标接口草图**：
```typescript
// To-Be Target Architecture Contract (features/reading)
export interface ReadingControlOverlayProps {
  readonly snapshot: Readonly<ReadingControlSnapshot>; // 由 ReadingSessionCoordinator.subscribe 投影得到
  readonly onIntent: (intent: ReadingControlIntent) => void; // 联合类型：SeekChapter | SetFontSize | ToggleAutoPage | OpenReplaceRules | ...
}
```

#### 组件 5：`ReadingDirectoryModule` & `ReadingTtsController`
- **`ReadingDirectoryModule`（4A 目录与书签）**：围绕 `ReaderDirectoryNavigationSurface` 收敛成单组件 `DirectoryView` + `BookmarkCoordinator`，仅通过 `navigateToAnchor()` 与 `ReadingSessionCoordinator` 交互，不持有翻页/布局控制器引用。
- **`ReadingTtsController`**：订阅 `ReadingSessionCoordinator.subscribe(...)`，通过 `getChapterSpeechText(chapterIndex)` 独立取正文并维护自己的朗读语段游标；TTS 跨章/换段的位置推进复用 `ReadingSessionCoordinator` 同一条合并进度通道；全权封装 `platform/tts/`（`AVSession`、焦点租约、后台长时任务）与 `ReaderTtsPrivacyPreferences` 隐私门禁，**不侵入 `ReadingTurnStage` 状态机**。

#### 4.2.6 进度写入合并与并发规则（单通道 + 3 态终态收口）

为防止执行阶段重新发明出 550 行的 `ReadingSessionProgressOwner` 状态机，协调器内的进度写入泳道（按 `(sourceId, bookId)` 串行）严格受以下 4 条规则约束：
1. **最多「1 个在途 + 1 个最新待发」槽位**：同一时刻最多只有 1 笔 `activeOp` 正在向 Core 发送；在它返回前，所有新到来的翻页/滚动停稳/TTS 语段推进都在内存中**直接覆盖 `pendingLatest`**（被覆盖的中间页直接结算为 `superseded`，**例如连续快翻 10 页，第 2–9 页全部内存合并，实际最多只向 Core 写 2 次**，绝不排队写 10 次）。
2. **单一结算渠道与 3 态定义**：协调器不再同时提供 Promise 返回值 + 另一套阶段回调，所有消费方只从 `snapshot.lastSettlement` 读取唯一结果：
   - **`committed`**：Core 确认写入（含新 `progressRevision`），清掉该 `operationId`，若有 `pendingLatest` 则立即续发；
   - **`superseded`**：未发送即被更新目标覆盖，直接丢弃，不报错、不阻塞；
   - **`unknown`**：请求超时或进程/网络中断，无法确认 Core 是否已落盘。**Host 绝不自建复杂读回猜测队列**，而是保留该 `operationId`（配合 `ADR-A` 选型 A 落地后的 Core 有界回执），在后台或下次恢复时调用 `reading.progress.operation.query` 查终态：若 Core 查明已提交旧值且存在更新的 `pendingLatest`，立即推进发后者；若 Core 查明未执行，视有无更新目标决定补发或丢弃。
3. **三方消费方处理约定**：
   - **AutoPage**：以 `onNativeFramePresented`（物理翻页/滚动到达目标）为下一拍计时起点，**绝不等待 Core 落盘确认或被 `unknown` 卡停**；仅在用户手势打断、到达书末或章节加载失败（`snapshot.phase === 'error'`）时暂停。
   - **UI**：阅读页指示器（页码/进度百分比）在帧呈现完成时即时更新；遇到后台 `unknown` 时静默保留 `operationId` 待查重对账，不弹出干扰阅读的报错弹窗；仅在退出保存/关键操作明确失败且用户可见态需告知时提示。
   - **TTS**：自身持朗读语段游标，语音切换章节/进度走协调器同一条合并写入通道；即使某次后台进度落盘处于 `unknown`，也不中断 TTS 连续播报。

---

### 4.3 三条关键运行时序列图

#### 序列 1：进书与首帧呈现（低端机实测验证后淘汰 Host 磁盘快照抢跑）

```mermaid
sequenceDiagram
  actor User
  participant Shell as ReadingPageShell
  participant Sess as ReadingSessionCoordinator
  participant Core as Core Gateway
  participant Layout as ReadingLayoutEngine
  participant Stage as ReadingTurnStage

  User->>Shell: 打开书籍
  Shell->>Sess: openSession(target) (若旧dispose在途先串行等待)
  Sess-->>Shell: 广播 snapshot (phase="loading")
  alt Core 读取失败
    Sess->>Core: 读取书籍定位与当前章权威正文
    Core-->>Sess: 错误
    Sess-->>Shell: 广播 snapshot (phase="error", error=...) -> 展示重试页
  else Core 读取成功
    Core-->>Sess: 返回正文 + progressRevision + 处理版本
    Sess->>Layout: paginateChapter(doc, viewport, typography)
    Layout-->>Sess: 返回 PhysicalPage[] 与目标页索引
    Sess-->>Shell: 广播 snapshot (phase="ready", activeAnchor=...)
    Shell->>Stage: bindChapterPages(chapterIndex, pagination, pageIndex) 绘制首帧
    Sess->>Core: requestPrefetchWindow(neighborChapters)
  end
```

#### 序列 2：翻页动作、合并写入与异步终态对账（严格对齐 ADR-A）

```mermaid
sequenceDiagram
  actor Driver as 用户手势 / AutoPage
  participant Stage as ReadingTurnStage
  participant Sess as ReadingSessionCoordinator
  participant Core as Core Gateway

  Driver->>Stage: 触发翻页 / 连续滚屏停稳 (生成 turnOperationId)
  alt 手势中途取消或生命周期失效
    Stage->>Sess: onTurnCancelled(turnOperationId, "gestureCancel")
    Stage->>Stage: 画面回弹，不更新进度
  else 原生动画 / 滚动到达目标页
    Stage->>Sess: onNativeFramePresented(event)
    Sess-->>Stage: snapshot 即时更新当前可见页 -> AutoPage 立即开启下一拍计时 (不被落盘阻塞)
    Note over Sess: 泳道已有 activeOp 在途时，连翻第 2..9 页只更新 pendingLatest (状态=superseded)
    Sess->>Core: 异步 flush: reading.progress.update (带 operationId)
    alt Core 正常提交
      Core-->>Sess: committed (progressRevision)
      Sess-->>Stage: 广播 lastSettlement (kind="committed") 并续发 pendingLatest
    else 超时或终端未回执
      Core--xSess: 失败 / 超时
      Sess-->>Stage: 广播 lastSettlement (kind="unknown", operationId)
      Sess->>Core: 后台查 reading.progress.operation.query(operationId) 收口终态
    end
  end
```

#### 序列 3：退出阅读与快速重进保护（防异步 `dispose` 竞态 + `INV-08` 释放顺序）

```mermaid
sequenceDiagram
  participant Shell as ReadingPageShell
  participant TTS as ReadingTtsController
  participant Stage as ReadingTurnStage
  participant Layout as ReadingLayoutEngine
  participant Sess as ReadingSessionCoordinator
  participant Res as Platform Image/Core Resources

  Shell->>TTS: 1. pause/dispose (释放 AVSession 与音频焦点)
  Shell->>Sess: 2. dispose()
  Sess->>Stage: 3. retireAndRelease() (停滚动/AutoPage/BookTurn XComponent 并完成最后一次结算拦截)
  Stage-->>Sess: 已无渲染帧消费
  Sess->>Layout: 4. disposeChapterCache()
  Sess->>Res: 5. releaseUnretainedReadingImages() (先停消费再释 PixelMap，防 use-after-free)
  Sess->>Res: 6. 关闭 Gateway 与作用域内窗口监听
```

---

## 五、已拍板的架构决策（ADR-A～ADR-D）与拆解后演进路线

### 5.1 已拍板建筑决策

| 决策号 | 核心问题 | 已拍板结论 | 关键落地约束与前置门禁 |
| :--- | :--- | :--- | :--- |
| **ADR-A** | **普通阅读进度 Core 操作身份与回执** | **选定方案 A**（Core `reading.progress.update` 补 `operationId` + 有界回执表与 `operation.query`） | 彻底淘汰 Host 侧 550L `ReadingSessionProgressOwner` 状态机、`ReadingProgressJournal` 与 `corruptBlocked` 永久锁死；协调器只保留 1 在途 + 1 待发合并泳道。 |
| **ADR-B** | **Exact47 之后 Schema 演进（`Library48`）** | **选定方案 A，拆两步 + 上线前降级门禁** | ① **旧版降级验证门禁**：目前 HarmonyOS [ReaderStartupStorageFailure.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderStartupStorageFailure.ts#L16-L21) 已把 `STORAGE_SCHEMA_TOO_NEW` 映射为“需要更新应用版本（`retryable: false`，仅退出、不修改数据）”并在 [ReaderStartupRecovery.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/pages/ReaderStartupRecovery.ets#L8-L49) 渲染；**上线前须实测确认旧 v47 Core 遇到 v48 库时三端均精确返回“版本过高”拒绝打开，绝不引导用户走恢复或重建**；<br>② **Step 1**：纯增量迁移（新增进度回执表与 R69 租约索引列）；<br>③ **Step 2**：触发器/未封存本地章投影语义修复单独一步。 |
| **ADR-C** | **WebDAV 同步 vs 分块库备份** | **选定方案 B（暂不合并）** | 无合并收益证据，仅从 `WebDavConfiguration.ts` 迁出 `bookshelfViewMode`，各自保持独立产品边界。 |
| **ADR-D** | **阅读域 4A / 4B / 4C 改造策略** | **混合策略 + `ReadingHostDeps` 隔离 + 按依赖并行** | ① 保留 A 类底座（~2.01 万行）与 Wave 2 B 类 8 域（3.05 万行）不重写；<br>② **4A**（目录书签原地合并）与 **4B**（控制面板旁路新壳）属纯 UI 层、不依赖 Core 改动，**可与 1b / 1c 并行推进**；<br>③ **4C** 强依赖 `1c (ADR-A)` 落地 + 低端机首帧延迟实测，且动手前必须先写好 **9 子端口 `ReadingHostDeps`（约数百行）** 把阅读域与老 `app/`/`ReaderRuntimeOwner` 彻底隔开。 |

> **若工程节奏决定暂缓 Schema 升版（`Library48` 延期），`ADR-A / ADR-B` 仅允许从以下两个显式备选中二选一（严禁模糊宣称“根因已除”）：**
> - **备选 B1（不升版 + 保留窄 Host 检查点）**：拆除 `ReadingProgressJournal` 里的 `corruptBlocked` 永久锁死并修复异步未等写窗；但因 Core 仍无普通进度操作回执，`INV-01` 结构根因依然敞开，新 `ReadingSessionCoordinator` 必须承接单槽检查点与回读对账逻辑。
> - **备选 B2（不升版 + 向 Android/iOS 看齐无盘日志）**：取消 Host 磁盘 `ReadingProgressJournal`（仅保留 1～2 个正式版周期的旧盘残留排空代码），内存中仅保留「1 在途 + 1 待发」+ `onBackground`/`dispose()` 阻塞 flush；**显式接受极端 `SIGKILL` 1ms 窗口最多回退 1 页的语义边界。**

### 5.2 按“根因安全 + 最小三端锁版”重排的执行路线

为减少三端因 Core 版本联动而反复重 pin 与全量回归，将第一优先级拆成 **1a / 1b / 1c** 三段独立交付：

1. **P1a：数据安全速效与防回潮门禁（不改 Core Schema）**
   - **HarmonyOS 宿主侧（不改 Core）**：[LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts) 补齐基于 Core 既有 `readLibraryBackupIdentityAsync` 的 live-DB 身份与写世代校验证明；
   - 将 `Reader-Core/bindings/harmony/sdk/generated/` 纳入 `entry/vendor/core-harmony/sdk/generated/`，在 [core-dependency-sync.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/lib/core-dependency-sync.mjs) 补全 schema SHA-256 指纹校验；
   - 收口并提交合入 Android / iOS dirty worktree 中已验证的 M4 / Core pin 修复，并扩展 [check-baseline-pins.mjs](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs) 纳入 `.worktrees/rebuild-android-*`；
   - 在 [check-architecture-ratchet.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/check-architecture-ratchet.mjs) 中新增 **“阅读控制器 `this.ctx.controllers.*` 互调次数（≤ 630）”**，并在 Core 检查脚本中锁定 **“裸 `conn.transaction` 数量（≤ 83 / 28 生产文件；`let tx = conn.transaction(` ≤ 72 / 26 文件）”** 防止回潮。

2. **P1b：Core 行为不变重构（1 次三端重 pin）**
   - 将 Core `sqlite_backend/` 剩余 **28 个生产文件 / 83 处裸 `conn.transaction`** 全部收归 Rust 类型强制的 `LayoutWriteTx<'a>` / `with_layout_write` 或显式发布守卫；纯只读不再开写事务，外部契约零变更。

3. **P1c：唯一一次 Schema 升版（1 次三端重 pin，配 `ADR-B` 两步迁移）**
   - **Step 1**：升版 `Library48`，落地 `ADR-A` 进度操作回执表与 R69 租约表索引列（保留 Exact47 老库兼容），并完成“旧 v47 Core 遇 v48 库安全拒开”降级验证；
   - **Step 2**：在 `Library48` 上修复触发器与未封存本地章投影语义，撤除 `visibility.rs`/`plan_publish.rs` 中约 200 行临时绕行代码。

4. **P2：阅读域五组件架构分步落地（4A / 4B 与 1b / 1c 并行；4C 先建 `ReadingHostDeps` 再动）**
   - **并行项（仅依赖清单 `02` 对应子域签认）**：推进 **4A（目录与书签原地压平）** 与 **4B（声明式 `ReadingControlOverlay` 新壳）**；
   - **串行项（强依赖 `1c` + 双端 M3/M4 对等闭环 + 清单 `02` 签认 + 低端机首帧延迟实测）**：先在阅读域入口落地 **9 子端口 `ReadingHostDeps`（约数百行）** 隔离 `app/` 与 `platform/`，再按第四章五组件边界落地 **4C**；仅在低端机首帧延迟实测达标后才淘汰 `ReaderOrdinaryFirstPagePersistence`。

5. **P3：低风险外围降噪与行为变更收口**
   - 落地 `AppScope` 拆解 `ReaderRuntimeOwner`、合并 12 个分散 `Preferences`、移除 `app/services/`（27f）与 `app/composition/`（5,147L）传话筒；
   - **门禁约束**：[LayoutInvariantNativeAudit.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/ui/layout/LayoutInvariantNativeAudit.ts) / `ReaderNativeLayoutAudit.ets` 等 QA 布局审计引擎**必须等到 4B 控制面板在真机和远程 VM 签认通过后再迁出**；
   - 行为变更尾项：仅迁出 `WebDavConfiguration.ts` 里的 `bookshelfViewMode`（遵循 `ADR-C` 不合并）；真机实测 `HttpExecuteHost` 6 类 `rcp` 绕过场景均达标后再收口网络单栈。

### 5.3 诚实体量账本（分步预期，非硬性 KPI）

- **当前实测基线（16.68 万行 = ETS/TS `162,115` + 生产 C++ `4,651`）**：
  - A 类核心真资产：**~2.01 万行**（保留不重写）
  - B 类非阅读 8 域：**3.05 万行**（其中 6 个共有域 `2.35 万行`，约为重建 Android `~1.0 万` / iOS `~1.28 万` 密度的 **1.8×～2.3×**，保留 Wave 2 成果不重写）
  - 阅读域 `features/reading/`：**6.88 万行**（`68,761L`，含已计入 A 类的 `0.24 万` 原生底座）
  - 外围 `app/ + ui/`：**4.28 万行**（`21,960 + 20,793`；若连同 `pages/` `1,866` 与 `common/` `5,156` 计约 **4.98 万行**）
- **两步落地预期**：
  1. 仅完成 **P2 阅读域三子域**（4A `0.95万→0.20万`、4B `1.51万→0.30万`、4C `4.33万→1.10万`，合计净减约 **5.2 万行**）→ 全仓降至 **约 11.5 万行**（并非只改阅读域就能到 9 万以内）；
  2. 叠加完成 **P3 外围胶水与 `ui/` 业务规格/审计清理**（再净减约 **2.5 万～3.5 万行**）→ 全仓方可落至 **9 万行以内（约 8.0 万～9.0 万行）**。
