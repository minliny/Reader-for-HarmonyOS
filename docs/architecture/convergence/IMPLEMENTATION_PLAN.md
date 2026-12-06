# Reader for HarmonyOS & Core 完整实施方案（PR 级可执行蓝图）

> **前置依赖**：本实施方案严格依据已定案的 [ARCHITECTURE_PROPOSAL.md](./ARCHITECTURE_PROPOSAL.md)（`ADR-A = A`、`ADR-B = A 两步`、`ADR-C = B`、`ADR-D = 混合 + ReadingHostDeps`）及配套约束附录 [01](./01-asset-classification-and-boundaries.md)、[02](./02-device-adaptation-preservation-checklist.md)、[03](./03-state-authority-and-invariants.md)、[04](./04-target-module-boundaries.md) 拆解生成。  
> **红线总则**：每个 PR 单一目标、主干随时可编可装、涉及磁盘记录必过三态等价与升级排空；**Core 三端重 pin 严格控制在 2 次（`P1b` 与 `P1c-2`）**。

### 当前执行状态（2026-12-06 全量执行对齐）

| 项目 / 阶段 | 当前实际状态 | 关键事实、指标变化与硬件/VM 门禁余项 |
| :--- | :--- | :--- |
| **Android / iOS 工作树** | **已收口并完成第 2 次重 pin** | `.worktrees/rebuild-android-m4-20261202`（`a16ca0f2` → `9b8d5e9f` → `e026c8fe`）、`.worktrees/rebuild-ios-baseline-20261201`（`67aec0a` → `e07a692` → `ba8de91`）工作树完全干净，全部对齐 Core `87d11558`（`check-baseline-pins` `PASS`）。 |
| **Core `PR-1b`（裸事务收口）** | **已提交 (`7a817233`)** | 业务逻辑裸事务收归 `LayoutWriteTx`/`LayoutReadTx`（`sqliteRawTransactions` 基线压降至 `total=50, fileCount=22`，`library_export_capture.rs` 已抽共用只读 helper）。 |
| **Core `PR-1c-1`（`Library48` + ADR-A）** | **已提交 (`6476de66`)** | 含 `Library48` 增量表/R69 租约索引/ADR-A `operationId` 与 `operation.query`、`SchemaTooNew(48,47)` 降级门禁（三包全量测试保留 25 项与干净 HEAD `da00b16a` 一致的存量/缺夹具失败，0 回归）。 |
| **Core `PR-1c-2` + 逻辑写世代 API** | **已提交 (`f8f4251f` → `87d11558`)** | `Library48` 原生 `reader_documents_chapter_cache_update` 触发器放行 `processor_version IN (1, 2)`、`seal_local_chapter_revision_preserving_v2` 在 `user_version >= 48` 跳过临时替换并获测试证实；同步新增 Core FFI/NAPI `rc_library_live_database_proof_v1` / `observeLiveDatabaseProofAsync`（与双端逻辑 `writeGeneration` 对齐），**当前可作为 Library48 对外/VM 候选，仍需保数据覆盖安装与 VM 旅程验证**。 |
| **HarmonyOS NAPI + vendor + 第 2 次重 pin** | **已落地 (`210d2d479`)** | `libreader_core_napi.so` 已重编（`arm64-v8a` Release `76e27573...`）并同步 `entry/vendor/core-harmony`、`scripts/core-dependency.json` 与 Android/iOS pin 至 `87d11558`。 |
| **`PR-1a-1`（`LocalRecoveryGateway` 逻辑写世代校验）** | **已合入主收敛分支 (`fafd9dd85`)** | `ReaderRuntimeOwner.observeLiveDatabaseProof()` 已切换为直接调用 Core NAPI `observeLiveDatabaseProofAsync`，淘汰隔离分支中的文件头/WAL 哈希方案；`portable-backup-behavior.test.ts` 新增 4 项回滚门禁测试全过（真机中断恢复 → 重启 → 回滚仍属真机验证项）。 |
| **`PR-2a`（4A 目录与书签原地压平）** | **已合入 (`64d58e2e8` / `5a8515d8f`)** | 合并/删除 16 个 4A 微型碎片文件，`nonComponentUiFiles` 棘轮收紧 `135 → 134`、`observedMaxImportsPerFile` `69 → 67`，保留 `DEV-UI-01` 与 `DEV-UI-02`（待 VM `J2`/`J4`/`J11` 终验）。 |
| **`PR-2c-0`（9 子端口 `ReadingHostDeps`）** | **已合入 (`652315a26` / `95a48f5b4`)** | 落地 [ReadingHostDepsAdapter.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReadingHostDepsAdapter.ts)（9 子端口生产适配）与 `ReadingHostDeps` 接入；**低端实测机停用 `ReaderOrdinaryFirstPagePersistence` 首帧延迟对比测试仍待硬件测量**。 |
| **`PR-2b` + `AppScope`（4B 声明式控制岛 + 应用作用域）** | **已合入 (`8ced97d76` / `87d93d6fd`)** | 完成 [ReadingControlOverlay.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReadingControlOverlay.ets)（1,222L 全声明式控制岛）与 [AppScope.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/AppScope.ts) 在 `EntryAbility` / `ReaderRuntimeOwner` 接入；**`ReaderControlLayout.ts` / `ReaderControlPanelHost.ets` / `LayoutInvariantNativeAudit.ts`（`PR-3a`）暂保留，待折叠屏真机视觉与远程 VM `J8`–`J11` 签认后删**。 |
| **`PR-2c-1/2`（原生适配 + 排空 + 50% 控制器解耦）** | **已合入 (`dbdff46e4` / `2d77da064`)** | 落地 [ReadingNativeLayoutAdapter.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingNativeLayoutAdapter.ts)、[ReadingNativeTurnStageAdapter.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingNativeTurnStageAdapter.ts)、[ReadingProgressJournalDrain.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingProgressJournalDrain.ts)（三态等价排空）；**`readingCtxControllersCalls` 真实削减 `638 → 314`（-50.8%）并锁入棘轮**；旧 7 控制器与 `ReadingEntryLifecycle`/`ReadingSessionGateway` 整批切换删除仍待低端机首帧基准 + VM `J1`–`J13` / 保数据实测后落地。 |
| **`PR-3c`（`ADR-C = B` `BookshelfViewModeStore`）** | **已合入 (`4f6a07c9d`)** | [BookshelfViewModePreferences.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/BookshelfViewModePreferences.ts) + `BookshelfViewModeStore` 正式接管 `bookshelfViewMode` 读写与版本兼容隔离，`WebDavConfiguration.ts` 仅保留 WebDAV 同步与分块库备份（`crossFeatureEdges: 0`）。 |
| **`PR-3d`（`rcp` 网络单栈裁决）** | **硬件门禁待测** | API 23 真机 6 类 `DEV-NET-01` 绕过条件全部取证后方可移除 `@ohos.net.http` 兜底。 |

---

## 一、总体执行拓扑与 PR 总览

```mermaid
flowchart LR
  subgraph TRACK_CORE["轨道 1：Core 数据安全与 Schema 升版 (仅 2 次三端重 pin)"]
    P1A1["PR-1a-1\nHarmonyOS M4写世代校验"]
    P1A2["PR-1a-2\nsdk/generated入vendor+指纹"]
    P1A3["PR-1a-3\n合入双端WT+三端pin门禁"]
    P1A4["PR-1a-4\n棘轮锁630互调+83裸事务"]
    P1B["PR-1b (重pin #1)\nCore 83处裸事务 -> LayoutWriteTx"]
    P1C1["PR-1c-1 (Step 1)\nLibrary48 增量表+v47拒开测试"]
    P1C2["PR-1c-2 (Step 2, 重pin #2)\n触发器/首次封存修复+删visible_v1"]

    P1A1 --> P1B
    P1A2 --> P1B
    P1A3 --> P1B
    P1A4 --> P1B
    P1B --> P1C1 --> P1C2
  end

  subgraph TRACK_READ["轨道 2：HarmonyOS 阅读域五组件收敛 (不重写 A 类与 B 类)"]
    P2A["PR-2a (4A 原地合并)\n目录与书签 9.5k -> ~2k"]
    P2B["PR-2b (4B 声明式新壳)\n控制面板 15.1k -> ~3k"]
    P2C0["PR-2c-0 (4C 前置)\n9子端口ReadingHostDeps + 低端机首帧实测"]
    P2C1["PR-2c-1 (4C-1)\nLayoutEngine + TurnStage + TurnStageHostSink"]
    P2C2["PR-2c-2 (4C-2)\nSessionCoordinator + 合并泳道 + 删630互调与旧进度机"]

    P2A --> P2B
    P2C0 --> P2C1 --> P2C2
  end

  subgraph TRACK_TAIL["轨道 3：外围降噪与行为变更尾项"]
    P3A["PR-3a\n剥离QA布局审计 (更新CI)"]
    P3B["PR-3b\nAppScope + 删services/composition + Preferences"]
    P3C["PR-3c (ADR-C)\nWebDavConfiguration 迁出 bookshelfViewMode"]
    P3D["PR-3d\nHttpExecuteHost 实测6类rcp绕过后决定单栈"]
  end

  P1C2 --> P2C2
  P2B --> P3A
  P2C2 --> P3B
  P3A --> P3B
  P3B --> P3C --> P3D
```

### 全部 16 个 PR 速查总表

| PR 编号 | 所在仓库 | 并行组 | 核心产出 | 主要闭合项 |
| :--- | :--- | :--- | :--- | :--- |
| **PR-1a-1** | HarmonyOS | P1a（可并行） | `LocalRecoveryGateway` 补 live-DB 身份与写世代校验 | `INV-04` 鸿蒙端 |
| **PR-1a-2** | HarmonyOS | P1a（可并行） | `sdk/generated/` 入 vendor + `sync-native` SHA-256 门禁 | 防协议漂移 |
| **PR-1a-3** | Android / iOS / Governance | P1a（可并行） | 合入双端 dirty WT + `check-baseline-pins.mjs` 扩三端与语义 | `INV-04`/`INV-06` |
| **PR-1a-4** | HarmonyOS + Core | P1a（可并行） | 棘轮增锁 `≤630` 互调 + Core `≤83` 裸事务防回潮 | 防补丁回潮 |
| **PR-1b** | Core → 三端 | P1b（重 pin #1） | 28 文件 / 83 处裸 `conn.transaction` 收归 `LayoutWriteTx` | `INV-03` |
| **PR-1c-1** | Core | P1c Step 1 | `Library48` 增量表/索引 + v47 遇到 v48 安全拒开实测 | `INV-01`/`INV-02`（Core） |
| **PR-1c-2** | Core → 三端 | P1c Step 2（重 pin #2） | 触发器/未封存本地章语义修复 + 撤 `visible_v1` 约 200L 绕行 | `INV-05` |
| **PR-2a** | HarmonyOS | 与 P1b/P1c 并行 | 4A 目录与书签原地合并（9.5k → ~2k） | `DEV-UI-01/02` |
| **PR-2b** | HarmonyOS | 与 P1b/P1c 并行 | 4B 声明式 `ReadingControlOverlay` 新壳（15.1k → ~3k） | 4B 真机签认（解锁 PR-3a） |
| **PR-2c-0** | HarmonyOS | 与 P1c 并行 | 9 子端口 `ReadingHostDeps` 适配器 + 低端机首帧延迟实测 | 解除 P2/P3 耦合死锁 |
| **PR-2c-1** | HarmonyOS | 4C-1 | `ReadingLayoutEngine` + `ReadingTurnStage` + `TurnStageHostSink` | 统一翻页接口 + 跨章/滚屏 |
| **PR-2c-2** | HarmonyOS | 4C-2（强依赖 P1c-2） | `ReadingSessionCoordinator` + 排空删旧进度机 + 删 630 互调网 | `INV-01`/`INV-08` 彻底闭环 |
| **PR-3a** | HarmonyOS | 强依赖 PR-2b 签认 | 剥离生产路径 QA 布局审计 + 更新 `run-impact-checks.mjs` | `DEV-VM-02` |
| **PR-3b** | HarmonyOS | P3 外围 | `AppScope` 拆 `RuntimeOwner` + 删 `services/composition` + 收 `Preferences` | `app/` + `ui/` 收口至 <9万行 |
| **PR-3c** | HarmonyOS | P3 尾项 | `WebDavConfiguration` 迁出 `bookshelfViewMode` | `ADR-C = B` |
| **PR-3d** | HarmonyOS | P3 最后 | 真机验 `rcp` 6 类绕过后定单栈或 `<120L` 窄兜底 | `DEV-NET-01` |

---

## 二、逐 PR 可执行交付卡

### Track P1a：数据安全速效与防回潮（不改 Core Schema，四卡可并行）

#### `PR-1a-1`：HarmonyOS M4 物理回滚 live-DB 身份与写世代校验
- **仓库与范围**：`Reader-for-HarmonyOS`（纯宿主改动，不改 Core）。
- **核心文件**：[LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts#L405-L439)、[ReaderRuntimeOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderRuntimeOwner.ts#L14)（复用已导入的 `readLibraryBackupIdentityAsync`）。
- **改动要求**：在触发 `runtime.storage.backup.restore` 之前必须捕获并比对 `databaseIdentity`、`libraryId`、`writerInstanceId`、`writeGeneration`；`MISSING` 绝不自动授权物理回滚；对齐 iOS `M4LiveDatabaseProof` 语义。
- **验收命令与门禁**：`node scripts/test-host.mjs --domain bookshelf`；新增与 iOS `M4BackupService` 对等的“回滚前库写世代漂移拦截”单测。

#### `PR-1a-2`：HarmonyOS 纳入 `sdk/generated/` 与 `sync-native` 指纹门禁
- **仓库与范围**：`Reader-for-HarmonyOS`。
- **核心文件**：`Reader-Core/bindings/harmony/sdk/generated/` → `entry/vendor/core-harmony/sdk/generated/`、[scripts/lib/core-dependency-sync.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/lib/core-dependency-sync.mjs)、[tools/reader-core-inputs.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/tools/reader-core-inputs.mjs)。
- **改动要求**：将 8 个生成文件随同步带入 `entry/vendor/core-harmony/sdk/generated/`；在 `core-dependency-sync` 比对每个文件头部的 schema SHA-256 指纹与 `core-dependency.json` / Core 输入一致；实测 DevEco/Hvigor ArkTS 编译兼容生成文件内 `.ts` 显式后缀导入（仅做类型导出与同步，**不批量修改既有 ~345 个解码函数**）。
- **验收命令与门禁**：`node scripts/test-host.mjs --domain contracts` + HAP 编译检查。

#### `PR-1a-3`：合入双端 dirty worktree 并扩展跨仓联合门禁
- **仓库与范围**：`.worktrees/rebuild-android-m4-20261202`、`.worktrees/rebuild-ios-baseline-20261201`、`Reader-Core/governance/workspace/`。
- **核心文件**：Android `ReaderM4RestoreService.kt` / `ReaderM4Models.kt` / `pins.json`、iOS `M4BackupService.swift` / `M4RollbackAuthorization.swift`、[check-baseline-pins.mjs](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs)（先改受控源再用 `sync-workspace.mjs --write`）。
- **改动要求**：① 将双端未提交工作树已验证改动提交合入各自重构分支；② 扩展 `check-baseline-pins.mjs`，强制覆盖 `.worktrees/rebuild-android-*`，并增加跨仓图像分配等级等消费者语义一致性校验（防 WebP 类静默错位）。
- **验收命令与门禁**：`node Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs` + Android/iOS 原生 M4/Contract 测试。

#### `PR-1a-4`：双仓棘轮加码（锁定 630 互调与 83 裸事务防回潮）
- **仓库与范围**：`Reader-for-HarmonyOS` & `Reader-Core`。
- **核心文件**：[check-architecture-ratchet.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/check-architecture-ratchet.mjs)、[architecture-ratchet-baseline.json](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/architecture-ratchet-baseline.json)、`Reader-Core/scripts/check-file-size-ratchet.mjs`（或新增 Core 架构检查）。
- **改动要求**：① HarmonyOS 棘轮新增跟踪 `ctxControllersCalls`（当前 `<= 630`）与新收敛域禁止 `*Gateway` 外透传 `JsonObject`；② Core 棘轮锁定 `sqlite_backend/` 裸 `conn.transaction`（排除 `with_layout_write` 与测试：`<= 83` 处 / `28` 生产文件；`let tx = conn.transaction(` `<= 72` 处 / `26` 文件）。
- **验收命令与门禁**：`node scripts/check-architecture-ratchet.mjs`（HarmonyOS 与 Core 各自全绿）。

---

### Track P1b：Core 行为不变重构（第 1 次三端重 pin）

#### `PR-1b`：Core `sqlite_backend/` 剩余 83 处裸事务收归 Rust 类型强制围栏
- **前置依赖**：`PR-1a-1`..`PR-1a-4` 全绿合入。
- **核心文件**：`Reader-Core/crates/reader-storage-sqlite/src/sqlite_backend.rs` 及剩余 **28 个生产文件**（`queries.rs`、`v2_entities/rules.rs`、`reader_ui_import_store.rs`、`library_sync_storage.rs`、`acquisition.rs`、`catalog.rs`、`source_switch_store.rs`、`chapter_download_store.rs`、`bookshelf_store.rs` 等）。
- **改动要求**：定义类型强制写作用域 `LayoutWriteTx<'a>`（由 `with_layout_write` 唯一构造，内部锁 `IMMEDIATE` 事务 + `assert_write_nonce_current`）；将除建库/迁移/恢复白名单外的全部业务写迁入 `LayoutWriteTx<'a>` 或显式 `PublicationWriteTx`；纯只读场景退回 `ReadConnGuard`；**不改任何 SQLite Schema 与对外 RPC 契约**。
- **验收命令与门禁**：Core `cargo test -p reader-storage-sqlite -p reader-storage -p reader-runtime-remote`、`bash Reader-Core/scripts/build-harmony-napi.sh`、同步三端执行 **第 1 次 Core 重 pin** 并跑通 `check-baseline-pins.mjs`。

---

### Track P1c：唯一一次 Schema 升版 `Library48`（配 `ADR-B` 两步迁移与第 2 次重 pin）

#### `PR-1c-1`（Step 1）：`Library48` 增量表与索引列 + 旧 v47 降级拒开测试
- **前置依赖**：`PR-1b` 完成。
- **核心文件**：`Reader-Core/crates/reader-storage-sqlite/src/sqlite_backend/{compatibility.rs, schema_migration.rs, reading_progress_store.rs, manga_storage_policy.rs}`、`Reader-Core/protocol/`、`Reader-Core/scripts/protocol-arkts-bindings.mjs`（仅生成 Schema 新字段，不加 TS 运行时解码器）。
- **改动要求**：
  1. 显式新增 `Library48` 布局准入（保留 Exact47 老库无损升级路径与 452 对象历史测试）；
  2. 新增 `ADR-A` 普通进度 `operationId` 有界回执表及 `reading.progress.operation.query` RPC（与 `reading.progress.update` 同事务原子提交）；
  3. 为 R69 `manga_materialization_leases` 补齐 `(source_id, book_id, chapter_index)` 索引列，替代 `json_extract` 字符串匹配；
  4. **上线前必过降级门禁**：用旧 v47 Core 代码打开已升级到 `Library48` 的库文件，验证**三端均精确返回 `STORAGE_SCHEMA_TOO_NEW`**（HarmonyOS 侧对应 [ReaderStartupStorageFailure.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderStartupStorageFailure.ts#L16-L66) → `ReaderStartupRecovery.ets` 仅提示更新并退出，绝不误导走恢复或重建）。
- **验收命令与门禁**：Core 全量 `cargo test`、`node Reader-Core/scripts/test-protocol-bindings.mjs`、Exact47→Library48 迁移与 v47 拒开测试。

#### `PR-1c-2`（Step 2 → 重 pin #2）：在 `Library48` 上修复触发器与未封存章投影
- **前置依赖**：`PR-1c-1` 全绿。
- **核心文件**：`crates/reader-runtime-remote/src/remote/remote_content_positions/{visibility.rs, plan_publish.rs}`、`crates/reader-storage-sqlite/src/sqlite_backend/compatibility.rs`。
- **改动要求**：修正触发器与未封存本地章首次封存投影语义，撤除 `f57a13dd` 新增的约 200 行 `visible_v1` / 事务外重发投影临时绕行代码；重新生成三端协议绑定，完成 **第 2 次（也是最后一次）三端重 pin**。
- **验收命令与门禁**：`cargo test` + `node Reader-Core/scripts/test-protocol-bindings.mjs` + `node Reader-Core/governance/workspace/scripts/check-baseline-pins.mjs` + 三端各自集成测试全绿。

---

### Track P2：HarmonyOS 阅读域五组件架构分步落地

> **并行节奏**：`PR-2a`（4A）、`PR-2b`（4B）与 `PR-2c-0`（4C 前置准备）不依赖 Core Schema 改动，**签认清单 `02` 对应条目后可与 `PR-1b` / `PR-1c` 并行开工**；`PR-2c-2` 强依赖 `PR-1c-2`、双端 M3/M4 对等闭环与 `PR-2c-0`。

#### `PR-2a`（4A）：目录与书签面原地压平（9,488L → ~2,000L）
- **保留锚点（来自 `02`）**：`DEV-UI-01`（目录内搜索框 IME 焦点修复）、`DEV-UI-02`（44vp 热区与 VM 控件 ID）。
- **核心动作**：围绕已共享的 [ReaderDirectoryNavigationSurface.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets) 收口 4 套入口外壳与 20+ 个微型碎片（`ReaderDirectoryJumpProof`、`ReaderFullDirectoryBudget`、`ReaderControlDirectoryGeometry` 等），对外仅保留 `DirectoryView` 与 `BookmarkCoordinator`。
- **验收命令与门禁**：`node scripts/test-host.mjs --domain detail-reading` + 远程 VM 旅程 `J2`/`J4`/`J11`。

#### `PR-2b`（4B）：声明式阅读控制面板 `ReadingControlOverlay`（15,078L → ~3,000L）
- **保留锚点（来自 `02`）**：`DEV-WIN-01`（折叠屏/宽窄屏控制岛定位）、`DEV-WIN-03`（HDS `uiMaterial` 模糊）、`DEV-TTS-03`（TTS 隐私入口）、`DEV-UI-02`（VM 控件 ID）。
- **核心动作**：旁路新建纯声明式 `ReadingControlOverlay`（原生 Flex/Column + Sheet + 系统动效，消费只读快照与发 `ReadingControlIntent`），覆盖亮度/排版/字体/主题/TTS/AutoPage/替换规则入口/章节滑块全部真功能；验收切换后整批删除 [ReaderControlLayout.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts)（1,513L）、`ReaderControlPanelHost.ets`（1,781L）及 `ReaderControlState.ts`（1,199L）。**4B 真机与 VM 签认通过后，解锁 `PR-3a`。**
- **验收命令与门禁**：`node scripts/test-host.mjs --domain detail-reading` + 远程 VM `J8`/`J9`/`J10`/`J11` + 折叠屏/多窗真机视觉核对。

#### `PR-2c-0`（4C 前置）：落地 `ReadingHostDeps` 9 子端口 + 低端机首帧延迟实测
- **核心动作**：
  1. 在 `features/reading/` 边界定义并实现 **9 子端口 `ReadingHostDeps`**（`core`、`images`、`windowAndInteraction`、`preferences`、`theme`、`fonts`、`tts`、`brightness`、`shareAndRecords`，约数百行薄适配器挂在现有 `app/`/`platform/` 上），切开 50 个阅读文件对 45 个 `app/` 模块与 14 个 `platform/` 模块的直引依赖；
  2. 在低端实测机/基准环境对比“启用 vs 停用 `ReaderOrdinaryFirstPagePersistence` 首帧磁盘快照”的冷启动首帧延迟数据，产出实测回执，作为 `PR-2c-2` 是否删除首帧磁盘快照的唯一判据。
- **验收命令与门禁**：`node scripts/test-host.mjs --domain detail-reading` + 首帧延迟实测记录。

#### `PR-2c-1`（4C-1）：`ReadingLayoutEngine` 与 `ReadingTurnStage` + `TurnStageHostSink`
- **前置依赖**：`PR-2c-0`、`PR-2a`。
- **保留锚点（来自 `02`）**：`DEV-RND-01`（C++ BookTurn `XComponent` 与纹理）、`DEV-RND-02`（`ReaderNativeParagraph` 排版测量）、`DEV-RND-03`（帧呈现/落盘/取消三确认时点）。
- **核心动作**：收拢测量管线与分页索引到 `ReadingLayoutEngine`；实现 `ReadingTurnStage`（显式拆分 `stepPagedNext`/`Previous` 与 `scrollByViewport`、跨章取页 `requestAdjacentChapter`、AutoPage 跟随 `onNativeFramePresented`）与单向 `TurnStageHostSink`，完成四翻页模式接管并保留 A 类原生底层底座。
- **验收命令与门禁**：`tests/cpp-bookturn` + `node scripts/test-host.mjs --domain detail-reading` + VM `J4`/`J10`。

#### `PR-2c-2`（4C-2）：`ReadingSessionCoordinator` 切换与彻底清盘旧 7 控制器网
- **前置依赖**：`PR-1c-2`（Core `operationId` 回执落地）+ `PR-2c-0`（`ReadingHostDeps` & 首帧延迟达标）+ `PR-2c-1` + 双端 M3/M4 对等验证闭环 + 清单 `02` 全阅读域签认。
- **核心动作**：
  1. 落地 `ReadingSessionCoordinator`：统一 `Local`/`Remote`、实现 `subscribe()` 唯一快照流（含 `loading`/`ready`/`error`/`disposing`/`disposed`）、内部「1 在途 + 1 待发」进度合并泳道对接 Core `operationId` 回执、异步 `dispose()` 防重入串行保护，以及按 `INV-08` 严格执行的“停 TTS/TurnStage → 清布局缓存 → 释放图片原生资源 → 关 Gateway”销毁顺序；
  2. 独立外挂 `ReadingTtsController`（经 `getChapterSpeechText` 取正文、`ReadingHostDeps.tts` 驱动 `AVSession`/焦点/隐私）；
  3. 对现存用户 `ReadingProgressJournal` 做一次性启动排空对账（未决进 Core → 确认清理），确认无误后整批删除 `ReadingEntryLifecycle.ts`（2,473L）、`ReadingSessionGateway.ts`（1,969L）、`ReadingSessionProgressOwner.ts`（550L）、`ReadingProgressJournal.ts`（含 `corruptBlocked`）、7 个旧控制器及 `ReadingSessionContext.ets`（**将 630 处 `ctx.controllers.*` 清零**）；若 `PR-2c-0` 实测达标则同步删除 `ReaderOrdinaryFirstPagePersistence`。
- **验收命令与门禁**：`node scripts/test-host.mjs --all`、`node scripts/check-architecture-ratchet.mjs`、远程 VM 全量核心旅程（`J1`–`J4`、`J9`–`J13`）+ 存量老数据覆盖安装保数据前后证。

---

### Track P3：外围低风险降噪与行为变更尾项

> **核心纪律**：绝不为了降行数重写稳定的 A 类底座（~2.01 万行）或 Wave 2 已收敛 B 类 8 域（3.05 万行）。

#### `PR-3a`：剥离生产路径 QA 布局审计与冗余探针（**强依赖 `PR-2b` 签认**）
- **核心文件**：`ui/layout/LayoutInvariantNativeAudit.ts`（620L）、`TransitionInvariantEvaluator.ts`、`LayoutInvariantEvaluator.ts`、`app/diagnostics/` 非 VM 必需录制器、[scripts/ci/run-impact-checks.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/ci/run-impact-checks.mjs)。
- **改动要求**：将上述离线 QA 布局审计迁出 `entry/src/main/ets/`，**完整保留 `ReaderProductScope.ts` → `ReaderPublicFixtureScope.ts` 远程 VM 9 旅程同包钩子**；同步更新 `run-impact-checks.mjs` 中的设计契约路径，移除 `SourceWire.ts:38-51` 测试夹具。
- **验收命令与门禁**：`node scripts/ci/run-impact-checks.mjs` + `scripts/vm-journeys.mjs`。

#### `PR-3b`：落地 `AppScope` 与外围胶水 / `ui/` 收口
- **前置依赖**：`PR-2c-2`、`PR-3a`。
- **核心文件**：`app/ReaderRuntimeOwner.ts`（1,129L）、`app/services/`（27 文件）、`app/composition/`（39 文件 / 5,147L）、`app/` 下 6 个 `*Preferences.ts`、`ui/surfaces/ReaderSurfaceSpecs.ets`（959L）、`features/reading/application/ReadingRecordGateway.ts`（旧 outbox 排空）。
- **改动要求**：
  1. 将 `ReaderRuntimeOwner` 拆成 `EntryAbility` 显式持有的 `CoreRuntimeHost` + `PlatformHostBundle` + `AppPreferencesRegistry`，将棘轮中 8 个可变 `static` 文件与 12 个 `Preferences` 收拢；
  2. 直连页面与领域协调器，删除 `app/services/` 与 `app/composition/` 传话筒并清零棘轮旧边；
  3. 归还 `ReaderSurfaceSpecs.ets` 与 `ui/patterns/` 中的业务硬编码，保留 `DEV-UI-01`（IME 焦点）、`DEV-UI-02`（热区）、`DEV-WIN-03`（HDS 材质）、`ReaderStartupRecovery.ets` 与 `ReaderAtomicSnapshotFile.ts`；
  4. 启动安全排空旧 `ReadingRecordGateway` 1MB `delta-outbox-v2` 后直写 Core，并清理残余旁路 Store。
- **验收命令与门禁**：`node scripts/test-host.mjs --all` + `node scripts/check-architecture-ratchet.mjs` + 远程 VM 核心旅程。

#### `PR-3c`：WebDAV 配置解耦（遵循 `ADR-C = B`）
- **核心文件**：[WebDavConfiguration.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/sync/application/WebDavConfiguration.ts)（861L）。
- **改动要求**：仅将非 WebDAV 的 `bookshelfViewMode` 迁入通用书架偏好，保留 `WebDavCredentialStore` + `WebDavRestoreAnchor.ts` 与同步/分块库备份两套独立产品功能。
- **验收命令与门禁**：`node scripts/test-host.mjs --domain settings-sync-rss` + VM `J1`/`J14`。

#### `PR-3d`：网络 `HttpExecuteHost` 单栈评估与收口（最后执行）
- **核心文件**：[HttpExecuteHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/HttpExecuteHost.ts#L830-L855)、[NetworkRoutePolicy.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/NetworkRoutePolicy.ts)。
- **改动要求**：在真实 HarmonyOS 设备逐项取得 API 23 `rcp` 对 `DEV-NET-01` **全部 6 类绕过条件**（WebDAV 内网、自定义动词、`responseMaxBytes`/`binarySink`、非 `CONNECT`/`TRACE`、系统代理/HTTPS PAC、活跃 DNS pin）的实测通过证据；全部达标后移除 `@ohos.net.http` 主干与全局 DNS 串行锁，若有少数场景不达标则只保留 `<120L` 显式窄兜底。
- **验收命令与门禁**：`tests/network/` 全绿 + 真机代理/弱网/WebDAV 实测回执。

---

## 三、若触发 `ADR-A / ADR-B` 备选路径时的裁剪对照

若工程节奏明确决定暂缓 Schema 升版（跳过 `PR-1c-1` 与 `PR-1c-2`），按如下表格裁剪并严格锁定边界：

| 调整点 | 备选 B1（不升版 + 保留窄 Host 检查点） | 备选 B2（不升版 + 向双端看齐无盘日志） |
| :--- | :--- | :--- |
| **`PR-1c-1` / `PR-1c-2`** | 跳过（Core 保留 Exact47 + ~200 行 `visible_v1` 绕行 + R69 `json_extract` 清理） | 跳过（同左） |
| **`PR-2c-2`（4C-2）变化** | **不删除检查点**：协调器仍需持有单槽主机检查点与回读对账，仅拆除 `ReadingProgressJournal` 的 `corruptBlocked` 永久锁死并把 `onDispatch` 落盘竞争收窄；**明确 `INV-01` 无 Core 回执根因仍敞开** | **取消磁盘 `ReadingProgressJournal`**：仅保留 1～2 个正式版周期的旧盘排空清理器；协调器内存「1 在途 + 1 待发」+ `onBackground`/`dispose()` 阻塞 flush；**明确接受极端 `SIGKILL` 1ms 窗口最多回退 1 页** |
| **Core 三端重 pin 次数** | 从 2 次降为 **1 次（仅 `PR-1b`）** | 从 2 次降为 **1 次（仅 `PR-1b`）** |

---

## 四、里程碑体量预期与停止红线

### 4.1 诚实体量预期（仅作方向核对，绝不作为硬性 KPI）

| 里程碑 | 预期变化 | 全仓参考体量（`ets` + 生产 `cpp`） |
| :--- | :--- | :--- |
| **当前基线（`e4909d38e`）** | A 类 2.01 万 + B 类 3.05 万 + 阅读 6.88 万 + `app/ui/pages/common` 4.98 万 | **16.68 万行** |
| **P1 完成（`PR-1a`..`PR-1c`）** | Core 数据安全与三端基线收口，HarmonyOS 增 `ReadingHostDeps` | ~16.7 万行（持平，夯实底座） |
| **P2 完成（`4A` + `4B` + `4C`）** | 阅读域 6.88 万 → ~1.6 万～1.9 万（净减 ~5.2 万）；A/B 类全数保留 | **约 11.5 万行** |
| **P3 完成（`PR-3a`..`PR-3d`）** | 拆 `AppScope` + 删 `services/composition` + 剥离 QA 审计与 `ui/` 规格（再减 2.5 万～3.5 万） | **约 8.0 万～9.0 万行**（落入 9 万以内） |

### 4.2 停止与单 PR 回滚红线

出现以下任一情况必须立即停止当前 PR 并就地定位，严禁通过叠加临时双轨或标志位掩盖：
1. **保数据/升级证据不清**：任何涉及磁盘检查点退场（旧进度 journal / 旧 `ReadingRecordGateway` outbox / `Library48` 迁移）无法证明三态等价或无损迁移；
2. **降级安全失败**：`PR-1c-1` 测试中发现旧版 v47 Core 遇到 v48 库时未按预期返回 `STORAGE_SCHEMA_TOO_NEW`，而是误进重建或破坏性恢复；
3. **性能或体验回退**：`PR-2c-0` 实测低端机停用 `ReaderOrdinaryFirstPagePersistence` 后首帧延迟不可接受（则 `4C` 保留首帧热缓存机制而非盲删）；
4. **行为保留失守**：`02` 清单任一条真机行为、远程 VM 旅程（`J1`–`J4`、`J9`–`J13`）或 `scripts/test-host.mjs` 出现未解释失败；
5. **棘轮反弹**：任一收敛 PR 导致 `630` 处 `ctx.controllers.*`、83 处 Core 裸 `conn.transaction` 或 `bypassStoreFiles` 反向升高。
