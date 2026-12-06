# 04. 目标模块极简边界设计

> **性质说明**：本文件给出重构终态的目标分层、依赖红线与 P2 阅读域分步收敛边界。文中目标行数为**基于重建 Android（19.2k）/ iOS（26.6k）结构密度的方向参考，绝不作为硬性 KPI 验收指标**。

---

## 一、稳态目标架构与层级红线（参考体量：仅 P2 后约 11.5 万行；叠加 P3 后约 8.0 万～9.0 万行）

保留五层单向依赖架构（共有业务向双端重建看齐；HarmonyOS 独有业务按清晰宿主+协调器边界独立设计，不硬套双端空白模版）：

```text
  [ Core Vendor: @reader/core-harmony + sdk/generated ]   ← 唯一协议权威，sync-native 校验 SHA-256
                         ↑ (仅 Gateway 允许解码 JsonObject；网关之上禁裸 JSON)
  [ Platform Hosts ]                                      ← 网络(rcp单栈/兜底)、TTS、图片缓存、Backup、Window、Interaction、C++ BookTurn
                         ↑
  [ Feature Gateways & Coordinators ]                     ← 按业务域单一入口，无 Host 阴影缓存/冗余账本
                         ↑
  [ Feature Declarative UI ]  +  [ Thin ui/ Primitives ]  ← 纯 ArkUI 组件与设计令牌；无业务规格、无 QA 布局审计
```

### 棘轮校准策略（配合 P1a 执行）
核实当前 [check-architecture-ratchet.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/check-architecture-ratchet.mjs)（`schemaVersion: 2`）已经移除了早先的 `1500L` 与 `73 import` 硬上限并跟踪 4 项减法指标（当前 `bypassStoreFiles=5`、`mutableStaticFiles=8`、`nonComponentUiFiles=135`、`preferencesFiles=12`）。配合总方案 P1a/P3 进一步校准为：
1. **彻底淘汰催生洗白胶水层的机械边规则**：同步内联删掉 `app/services/`（27 文件）与 `platform/contracts/`（8 文件）后，清零历史遗留白名单边；
2. **新增架构防回潮真约束**：将 **阅读控制器 `this.ctx.controllers.*` 互调次数（当前 630 处）** 写入 HarmonyOS 棘轮单调下降指标，并在 Core 检查脚本锁定 **裸 `conn.transaction` 数量（当前 28 文件 / 83 处）**；同时禁止新建 Host 旁路双写文件、禁止 `nonComponentUiFiles` 净增、禁止新写/已收敛模块在 `*Gateway` 之外透传 `JsonObject`；保持 `runtimeValueCycles = 0`。

---

## 二、共有域与 HarmonyOS 独有域目标边界

### 1. 共有业务域（`bookshelf` / `source` / `search` / `downloads` / `manga` / `settings`）
- 维持 Wave 2 收敛成果（B 类 8 域合计 **3.05 万行**；其中 6 个共有域 **2.35 万行**，约为重建 Android `~1.0 万` / iOS `~1.28 万` 密度的 **1.8×～2.3×**），**保留不推倒重做**。
- P3 仅拆除它们挂在 `app/composition/` 下的路由转发包装，让页面直接持有各自 `Presentation`/`Orchestrator`；触及修改时按 `03` 清单第二节迁移到 `sdk/generated/` 生成类型。

### 2. HarmonyOS 独有域（独立边界，不硬对标双端）

| 独有能力 | 当前位置 | 稳态边界设计 |
| :--- | :--- | :--- |
| **WebDAV 同步与分块库备份** | `features/sync/`（5,805L） | `WebDavCredentialStore`（纯 `AssetStore` 凭据）+ `WebDavRestoreAnchor.ts`（已拆出）+ `SyncGateway`（单边解码）。按已拍板的 `ADR-C`，仅将 `bookshelfViewMode` 从 `WebDavConfiguration.ts` 迁出，**暂不合并同步与库备份两项功能**。 |
| **3D 仿真翻页** | `cpp/bookturn/`（4,651L）+ ETS 桥（1,120L） | C++ 渲染/求解器独立封装；对阅读域只暴露单一“翻页帧渲染 + 业务结算确认”接口，切断与章节业务状态的隐式纠缠。 |
| **折叠屏 / 多窗 / 握姿 / 智感手势** | `ReaderWindowCoordinator.ts`（1,168L）+ `platform/interaction/`（190L） | 收敛为单一 `WindowAndInteractionHost`，向顶层 Shell 输出纯只读窗口度量与手势事件流。 |
| **替换/字典/TXT 规则管理** | `RulesManagementGateway.ts` + `ReaderControlReplace*` | 规则 CRUD 与控制面板解耦，只向阅读渲染管线提供只读规则快照。 |
| **AutoPage / 阅读时长 / 自定义字体 / 系统迁移** | `ReaderAutoPage*` / `ReadingRecordGateway` / `ReaderCustomFontHost` / `backup/` | AutoPage 接入统一翻页结算接口；`ReadingRecordGateway` 在 `P3` 排空旧 outbox 后直写 Core；字体宿主与 `BackupExtensionAbility` 保持独立薄宿主。 |

---

## 三、P3 外围边界目标（低风险去噪，不干扰 Core 与阅读核心）

1. **`app/`（21,960L → 目标 ~6,000～8,000L）**：
   - 删除 `app/services/`（27 文件）；压平 `app/composition/`（39 文件 / 5,147L）与多余 Port 工厂；
   - 将 `app/` 下 6 个零散 `*Preferences.ts` 收拢为按域合并的薄偏好储存；
   - **迁出门禁**：`app/diagnostics/` 非必需布局观测与 `ui/layout/` 审计引擎（`LayoutInvariantNativeAudit.ts` 620L 等，~1,303L）**须等到 4B 阅读控制面板完成真机和远程 VM 签认后再迁出生产路径**，仅保留 `ReaderProductScope` → `ReaderPublicFixtureScope` 开关，并同步修改 [run-impact-checks.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/ci/run-impact-checks.mjs)。
2. **`ui/`（20,793L → 目标 ~5,000～6,500L）**：
   - 将混入 `ReaderSurfaceSpecs.ets`（959L）和 `ui/patterns/` 中的业务弹窗配置/目录视觉计算归还对应 Feature，使 `ui/` 只保留通用基础控件、排版令牌、无障碍热区与 `ReaderSurfaceMaterial` HDS 材质适配。

---

## 四、P2 阅读域（68,761L → 目标 ~1.5 万～2.2 万行含 C++）三子域收敛设计

> **分层准入门槛（见 [ARCHITECTURE_PROPOSAL.md](./ARCHITECTURE_PROPOSAL.md) 第五章）**：
> - **4A 与 4B 属纯 UI 层收敛，不依赖 Core 改动**：仅要求清单 `02` 对应子域签认通过，**可与 Core 1b / 1c 并行推进**；
> - **4C 属核心会话与翻页结算收敛**：动手前必须先写好 **9 子端口 `ReadingHostDeps`（约数百行）** 隔离 `features/reading` 50 个文件对 `app/`（45 模块）与 `platform/`（14 模块）的直接耦合，并等待 **1c（`ADR-A` 落地 `operationId` + 有界回执表）收口** + 重建 Android / iOS M3/M4 对等验证闭环 + 清单 `02` 对应子域签认；其中淘汰 `ReaderOrdinaryFirstPagePersistence` 首帧磁盘快照前还需补齐低端机首帧延迟实测。（若暂缓 `1c`，须明确启用 `ARCHITECTURE_PROPOSAL.md` 5.1 备选 B1 或 B2。）

每子域独立切换、独立通过 `test-host.mjs` + 远程 VM 旅程后再删旧代码：

### 4A. 目录与书签子域（当前 38 文件 / 9,488L → 目标 ~1,800～2,200L）
- **方案**：**原地压平合并**（可与 1b / 1c 并行）。
- **边界**：底层列表早已统一为 `ReaderDirectoryNavigationSurface`；删去 20+ 个几何预算、跳转证明、局部画笔切片（`ReaderDirectoryJumpProof`、`ReaderFullDirectoryBudget`、`ReaderControlDirectoryGeometry` 等），对外仅保留：
  1. `DirectoryView`（单目录组件，按入参区分全屏/抽屉/控制岛内嵌模式与小说/漫画/书签页签）
  2. `BookmarkCoordinator`（收口 `ReadingBookmarkGateway` 与 `ReadingOperationIntents` 对账）

### 4B. 阅读控制面板 / 控制岛子域（当前 36 文件含目录交叉 / 15,078L → 目标 ~2,500～3,500L）
- **方案**：**旁路新壳替换**（可与 1b / 1c 并行；真机/VM 签认完成后，P3 方可迁出 QA 布局审计引擎）。
- **边界**：淘汰 [ReaderControlLayout.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts)（1,513L 手算小数坐标与帧采样）和 `ReaderControlPanelHost.ets`（1,781L）；改用声明式 ArkUI Flex/Column + 系统 Sheet/动效重写为 `ReadingControlOverlay`，仅接收 `ReadingSessionCoordinator.subscribe(...)` 只读快照并发出 `ReadingControlIntent` 回调。

### 4C. 阅读进书、会话与核心 5 控制器子域（当前互斥 121 文件 / 43,293L → 目标 ~1.0 万～1.3 万行 + C++ 4.6k）
- **现状症结**：虽然 7 个控制器文件间 0 条静态 `import`，但通过 [ReadingSessionContext.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReadingSessionContext.ets) 在运行时形成了 **630 处 `this.ctx.controllers.*` 直接互调**（`PageTurn` 181、`Viewport` 104、`ChapterSession` 99、`Pagination` 85、`PlaybackAndControl` 78、`PageChromeAndContinuous` 61、`AuxiliarySession` 22）。
- **收敛目标（收编为单向职责边界 + 保留 A 类原生底座，严格遵循 `ARCHITECTURE_PROPOSAL.md` 第四章接口）**：
  1. **阅读会话与进书协调器（`ReadingSessionCoordinator`，替代 `ReadingEntryLifecycle` 2,473L + `ReadingSessionGateway` 1,969L）**：合并 `Local`/`Remote` 平行流与类型；按已拍板 `ADR-A`，改用 Core `operationId` + 有界回执表及协调器内「1 在途 + 1 待发」合并泳道，**彻底淘汰 550L `ReadingSessionProgressOwner`、`ReadingProgressJournal` 与 `corruptBlocked`**；淘汰 `ReaderOrdinaryFirstPagePersistence` 前必须先完成低端机首帧延迟实测；实现 `subscribe()` 唯一快照流与异步 `dispose()` 防重入串行保护。
  2. **排版与分页引擎（`ReadingLayoutEngine`，复用 `ReaderNativeParagraph` 底座）**：收口测量管线与分页索引，对外输出确定性的页区间（`PhysicalReadingPage`）与标量锚点。
  3. **翻页舞台与单向宿主槽（`ReadingTurnStage` + `TurnStageHostSink`）**：按分页（`bookTurn | flat | none`）与连续滚屏（`continuous`）清晰区分契约；舞台仅通过 `TurnStageHostSink` 上报 `onNativeFramePresented` / `onTurnCancelled` 与 `requestAdjacentChapter` 跨章取页；AutoPage 直接跟随 `onNativeFramePresented` 节拍推进，不被磁盘落盘阻塞。
  4. **独立 TTS 听书协调边界（`ReadingTtsController`）**：订阅会话快照并通过 `getChapterSpeechText()` 独立取章，自身维护朗读游标并复用协调器单进度合并通道；确保 `dispose()` 先停 TTS 与翻页消费再释放图片原生资源（`INV-08`）。

---

## 五、P3 行为变更尾项收口

1. **`HttpExecuteHost` 网络单栈评估**：在真机逐项验证 API 23 `rcp` 对清单 `02`（`DEV-NET-01`）列出的 6 类绕过条件支持度；全部达标后移除 `@ohos.net.http` 主干与全局 DNS 串行锁，如个别场景仍不达标则只保留 `<120L` 显式窄兜底。
2. **`features/sync` 配置解耦**：按已拍板 `ADR-C`，仅将 `bookshelfViewMode` 从 `WebDavConfiguration.ts` 迁出，保留同步与分块库备份各自独立能力。
