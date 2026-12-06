# 01. 资产分类与生死边界清单

> **基线**：`Reader-for-HarmonyOS` `refactor/subtractive-wave2` @ `e4909d38e`  
> **覆盖范围**：`entry/src/main/ets/` 全量 **42 个目录（689 文件 / 162,115 行）** + `entry/src/main/cpp/bookturn/`（**10 文件 / 4,651 行**）= **699 文件 / 166,766 行**（不遗漏、不重叠；另注 `entry/vendor/core-harmony/`、`foundation-contracts/`、`entry/src/ohosTest/`、`tests/` 与 `entry/src/main/cpp/tests/` 属于外部同步物或测试隔离区，不计入生产手写口径）。

---

## 一、全仓 100% 目录盘点与四分类总表

按“首要处置策略”把全仓目录划为互斥的四类（混合目录在第二节内展开细拆）：

| 类别 | 定义与处置原则 | 涉及目录 / 资产 | 文件数 | 行数 |
| :--- | :--- | :--- | ---: | ---: |
| **A 类：核心真资产与硬依赖** | 真机能力、C++ 引擎、系统边界与必需入口，**严禁误删**，只做边界封口 | `cpp/bookturn/`、`backup/`、`platform/*`（8 域）、`entryability/`、`reading` 底层原生绘制/3D桥 | 62 | 20,142 |
| **B 类：Wave 2 已收敛 / 冻结域** | 已减负至双端 1.4×～3.7× 或业务冻结，**只记边界、不再大拆**，后续随触碰渐进接生成类型 | `features/{bookshelf,discover,downloads,manga,search,settings,source,sync}` | 81 | 30,509 |
| **C 类：P3 低风险结构降噪** | QA 布局审计、非必需探针、棘轮洗白垫片、传话筒、业务混入 `ui/` 与散落 `Preferences`，**对照 `02` 清单分域剥离，不写内部旧接口文档** | `app/*`、`pages/`、`common/*`、`ui/*`、`platform/contracts/` | 364 | 49,783 |
| **D 类：P2 阅读三子域** | 满足分层准入门槛后按 **4A / 4B / 4C** 独立切换收敛，复用 A 类底层原语 | `features/reading/`（扣除已入 A 类的 7 文件 / 2,429 行后） | 192 | 66,332 |
| **合计** | **全量 100% 闭环口径** | **`ets/` 689 文件 + `cpp/bookturn/` 10 文件** | **699** | **166,766** |

> 补充说明：为便于工程核算，上表将 `pages/`（含必需页 `ReaderStartupRecovery.ets` 100L）、`app/(root)`（含必需单文件如 `ReaderAtomicSnapshotFile.ts` 70L、`ReaderProductScope.ts`、`ReaderWindowCoordinator.ts` 1,168L、`ReaderCustomFontHost.ts` 290L、`ReaderCoreGateway.ts` 427L）及 `common/`（含必需钩子 `ReaderPublicFixtureScope.ts`）按主归属计入 **C 类结构整合域**，并在第二节逐一标出“保留不删”清单，防止按目录误杀。

---

## 二、42 个生产目录 + C++ 全量明细（零遗漏）

### A 类：核心真资产与硬依赖（62 文件 / 20,142 行）

| 目录 / 资产 | 文件 | 行数 | 资产说明与生死边界 |
| :--- | ---: | ---: | :--- |
| [entry/src/main/cpp/bookturn/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/cpp/bookturn/bookturn_host.cpp) | 10 | 4,651 | 3D 仿真翻页 C++ EGL/求解器/NAPI 引擎（`CMakeLists.txt` 编译范围）。**永久保留**。 |
| `features/reading/ui/` 底层桥接与原生绘制原语 | 7 | 2,429 | `BookTurnNativeBridge.ets`（903L）、`BookTurnTextureCapture.ts`（192L）、`ReaderBookTurnSurface.ets`（25L）、`ReaderNativeParagraph.ets`（531L）、`ReaderReadingMeasurementNative.ets`（458L）、`ReaderNativeParagraphView.ets`（213L）、`ReaderNativeTextMeasurement.ets`（107L）。**作为 P2（4C）底座保留**。 |
| [platform/network/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/HttpExecuteHost.ts) | 11 | 6,104 | `ArkWebExecutor.ts`（1,363L）、`HttpExecuteHost.ts`（1,206L）、`CookieSessionStore.ts`（1,141L）、`HttpExecuteCodec.ts`（800L）等。**P3 行为变更尾项前保留双栈与 DNS pin/AssetStore Cookie 行为**。 |
| [platform/tts/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/HarmonyTtsHostRouter.ts) | 11 | 2,569 | 系统 TTS、HTTP TTS、AVSession、`HarmonyTtsBackgroundSession`、焦点与会话租约。**行为永久保留**。 |
| [platform/reading-resources/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts) | 5 | 2,055 | 图片磁盘缓存、正文图与漫画图片尺寸/像素限额宿主（`ReadingBodyImageHost.ts`、`MangaImagePlatform.ts`）。**限额与缓存语义保留**。 |
| [platform/share/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/share/ReaderSystemShareHost.ts) | 3 | 442 | 系统分享、文件保存与一碰传宿主。**保留**。 |
| [platform/interaction/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/interaction/HarmonySmartGestureHost.ets) | 3 | 190 | `HarmonyReaderGrip.ets`（握姿）、`HarmonySmartGestureHost.ets`（智感手势）、`ReaderHardwareKeyboard.ets`。**保留**。 |
| `platform/(root)` / `clipboard` / `bundle` / `accessibility` | 4 | 249 | `ReaderDocumentPickerActivity.ts`（105L）、`platform/clipboard`（61L）、`platform/bundle`（59L）、`platform/accessibility`（24L）。**保留**。 |
| [backup/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/backup/ReaderBackupExtensionAbility.ets) + [platform/backup/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/backup/LocalRecoveryFile.ts) | 7 | 800 | `ReaderBackupExtensionAbility` 系统迁移能力 + 本地恢复文件底包。**永久保留**。 |
| [entryability/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/entryability/EntryAbility.ets) | 1 | 653 | 应用生命周期、文件打开入口、启动恢复路由衔接。**保留**。 |
| *跨 C 类保留的单文件硬资产（行数计入 C 类）* | *(6)* | *(~2,050)* | [pages/ReaderStartupRecovery.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/pages/ReaderStartupRecovery.ets)（100L，`main_pages.json` 注册）、[app/ReaderAtomicSnapshotFile.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderAtomicSnapshotFile.ts)（70L）、[app/ReaderProductScope.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderProductScope.ts)、[common/diagnostics/ReaderPublicFixtureScope.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/common/diagnostics/ReaderPublicFixtureScope.ts)、[app/ReaderWindowCoordinator.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderWindowCoordinator.ts)（1,168L）、[app/ReaderCustomFontHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderCustomFontHost.ts)（290L）。 |

---

### B 类：Wave 2 已收敛 / 冻结域（81 文件 / 30,509 行）

> **处置策略**：**冻结范围、不重写，不编写内部现状接口文档**；共 3.05 万行（其中 6 个共有域 2.35 万行，约为重建双端密度的 1.8×～2.3×），仅在 P3 顺手移除残余夹具硬编码或做配置解耦，以及在修改触及时同步接入生成类型。

| 目录 | 文件 | 行数 | Wave 2 现状与遗留边界 |
| :--- | ---: | ---: | :--- |
| [features/source/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/source/application/SourceWire.ts) | 14 | 7,424 | Wave 2 已从 25.7k 减至 7.4k；仅剩 `SourceWire.ts:38-51` 离线探测夹具与残留 `SourceSwitchIntentStore.ts`（223L）待后续清理。 |
| [features/sync/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/sync/application/WebDavConfiguration.ts) | 16 | 5,805 | `WebDavRestoreAnchor.ts` 已在 `31606e5a1` 前独立拆分；[WebDavConfiguration.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/sync/application/WebDavConfiguration.ts)（861L）仍耦合 `bookshelfViewMode`。按 `ADR-C`（暂不合并同步与库备份）在 **P3 尾项**仅迁出 `bookshelfViewMode`。 |
| [features/bookshelf/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts) | 12 | 5,133 | Wave 2 已从 15.3k 减至 5.1k；含 M4 本地恢复入口 `LocalRecoveryGateway.ts`（847L）与待收口 `BookshelfManagementIntentStore.ts`（403L）。 |
| [features/manga/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/manga/application/MangaSession.ts) | 8 | 3,475 | Wave 2 已从 11.6k 减至 3.5k（含漫画阅读、换源回执 `MangaSourceSwitchGateway.ts` 382L）。 |
| [features/downloads/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts) | 10 | 3,028 | Wave 2 已从 9.3k 减至 3.0k；`31606e5a1` 已补强 `SharedDownloadStorageGateway.ts`（713L）。 |
| [features/settings/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/settings/application/RulesManagementGateway.ts) | 8 | 2,560 | Wave 2 已从 9.6k 减至 2.6k；含 HarmonyOS 独有 `RulesManagement` 替换/字典/TXT 目录规则管理。 |
| [features/search/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/search/application/SearchHost.ts) | 6 | 1,907 | Wave 2 已从 9.8k 减至 1.9k。 |
| [features/discover/](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/discover/ui/DiscoverPage.ets) | 7 | 1,177 | 由 `ReaderProductScope.ts` 在 `'l0'` 档位关闭，维持冻结。 |

---

### C 类：P3 低风险结构降噪域（364 文件 / 49,783 行）

> **处置策略**：**严禁为内部旧接口编写文档**。只剥离 QA 布局审计、棘轮洗白垫片、重复传话筒与混入 `ui/` 的业务硬编码；**凡涉及真实窗口、IME 焦点、触摸热区、VM 钩子与 HDS 材质，必须先对照清单 `02` 放行**。

| 目录 | 文件 | 行数 | 内部构成与降噪动作 |
| :--- | ---: | ---: | :--- |
| `app/(root)` | 59 | 10,926 | **保留**：`ReaderWindowCoordinator.ts`（1,168L，折叠屏/多窗/状态栏）、`ReaderCustomFontHost.ts`（290L）、`ReaderAtomicSnapshotFile.ts`（70L）、`ReaderProductScope.ts`、`ReaderPublicFixtureBridge.ts`、`ReaderCoreGateway.ts`（427L）、`ReaderRuntimeOwner.ts`（1,129L，瘦身边界）。<br>**剥离/合并**：6 个独立 `*Preferences.ts`（564L）、`ReaderHostSnapshotStore.ts`（194L）、`MangaOfflineNetworkProbe.ts`（262L）、`ReaderMangaPlatformDiagnostic.ts`（228L）及碎片宿主。 |
| `app/composition/` | 39 | 5,147 | 棘轮禁止跨 Feature/UI 调 Gateway 催生的传话筒和 Port 工厂（如 `AppRouteJourneyBindings.ets` 1,063L）。P3 压平直连。 |
| `app/navigation/` | 17 | 3,142 | 自定义保留路由栈与动效模型。P3 简化多余包装。 |
| `app/diagnostics/` | 10 | 2,222 | **仅保留 VM 旅程必需夹具注入钩子**（如 `ReaderVmJourneyFixture.ts` 109L 等服务 `startRemoteJourneyFixture` 的最小集合）；剥离 `ReaderNativeLayoutAudit.ets`（601L）、`ReaderVmLayoutObserver.ets`（563L）、`ReaderTransitionRecorder.ets`（321L）等离线/QA 布局录制器进工具链，同步更新 `scripts/ci/run-impact-checks.mjs`。 |
| `app/library/` | 7 | 440 | 封面显示与搜索辅助。保留必要工具并合并冗余小文件。 |
| `app/services/` + `platform/contracts/` | 35 | 91 | `app/services/`（27 文件 / 83L）与 `platform/contracts/`（8 文件 / 8L）纯 `re-export` 洗白垫片。随棘轮更新直连内联删除。 |
| `pages/` | 6 | 1,866 | **强制保留 `pages/ReaderStartupRecovery.ets`（100L，`main_pages.json` 入口）**；其余 5 个页面壳随 `app/navigation/` 一并瘦身。 |
| `common/(root)` | 31 | 2,641 | 手写公共契约与工具。新写/重写域迁向 `sdk/generated/`。 |
| `common/reading/` | 16 | 1,921 | `LocalReadingFlowTypes` 与 `RemoteReadingContract` 平行 DTO，随 P2（4C）合并。 |
| `common/diagnostics/` | 3 | 296 | **保留 `ReaderPublicFixtureScope.ts`（VM 9 旅程激活开关）**，移除多余诊断辅助。 |
| `common/network/` + `common/tts/` | 5 | 298 | 跨层少量公共模型。 |
| `ui/controls/` | 22 | 4,750 | 基础控件（含 798L `ReaderSearchField.ets`、415L `ReaderButton.ets`）。保留 IME 焦点恢复与热区语义，去除多余配置壳。 |
| `ui/surfaces/` | 18 | 3,701 | **保留 `ReaderSurfaceMaterial.ets` HDS 材质决策**；将 `ReaderSurfaceSpecs.ets`（959L）里硬编码的业务页面弹窗尺寸迁回业务或原生约束。 |
| `ui/layout/` | 34 | 3,694 | 剥离编进生产的布局审计引擎（`LayoutInvariantNativeAudit.ts` 620L、`TransitionInvariantEvaluator.ts` 271L、`LayoutInvariantEvaluator.ts` 256L、`ReaderIslandContrastEvaluator.ts` 156L，同步改 `run-impact-checks.mjs`），保留窗口几何/安全区基础。 |
| `ui/foundation/` | 36 | 3,221 | 色表、排版令牌、字体注册、窗口度量。维持薄令牌层，清除冗余工具。 |
| `ui/patterns/` | 10 | 2,609 | 把 `MangaDirectoryVisual.ts`（530L）、`SourceSwitchVisual.ts`（395L）、`NoCoverLayout.ts`（514L）等重型业务视觉计算简化或归位。 |
| `ui/feedback/` + `chrome/` + `platform/` | 16 | 2,818 | Toast/恢复提示/顶栏/系统弹窗/ArkWeb 宿主壳，保留真机表现后收敛多余包装。 |

---

### D 类：P2 阅读域三子域（192 文件 / 66,332 行；含 A 类底座后全目录 199 文件 / 68,761 行）

> **分层准入门槛（见 [ARCHITECTURE_PROPOSAL.md](./ARCHITECTURE_PROPOSAL.md) 第五章）**：**4A / 4B** 属纯 UI 层，仅依赖清单 `02` 对应子域签认、可与 `P1b`/`P1c` 并行；**4C** 须先建好 9 子端口 `ReadingHostDeps`，并等待 `P1c (ADR-A)` 收口 + 双端 M3/M4 闭环 + 清单 `02` 签认 + 低端机首帧延迟实测。未满足准入前**不启动 4C 结构切流**。  
> **口径互斥说明**：`ReaderControlDirectory*`（含 `ReaderControlDirectoryHost.ets` 1,056L、`ReaderControlDirectoryOperationsHost.ets` 610L、`ReaderControlDirectoryGeometry.ts` 236L、`ReaderControlDirectoryContent.ets` 169L 等）在功能上既是目录又挂在控制面板下，为保证行数列总和精确闭合，互斥口径下将全部目录/书签文件计入 **4A**，实际重构 **4B** 时注意把控制岛内的目录页签边界一并对齐。

| 子域 | 互斥文件 | 互斥行数 | 收敛策略与目标边界 |
| :--- | ---: | ---: | :--- |
| **4A：目录与书签面** | 38 | 9,488 | **原地压平**：底层已共用 `ReaderDirectoryNavigationSurface.ets`（1,275L），合并外围 20+ 个微型碎片文件（`JumpProof`、`FullDirectoryBudget`、`BookmarkWellPaint` 等）与重复全屏壳。目标 ~1,800～2,200 行。 |
| **4B：阅读控制面板 / 控制岛** | 33 | 13,551 | **旁路新壳替换**（若计入 `ReaderControlDirectory*` 交叉文件则为 36 文件 / 15,078L）：用 ArkUI 声明式布局 + 系统 Sheet 替换 [ReaderControlLayout.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts)（1,513L 手算 Figma 小数坐标 + 自建帧动画采样）与 `ReaderControlPanelHost.ets`（1,781L），完整保留排版/主题/亮度/TTS/AutoPage/替换规则。目标 ~2,500～3,500 行。 |
| **4C：进书、会话、分页翻页与核心控制器** | 121 | 43,293 | **复用 A 类原生绘制/BookTurn 底座 + 分边界合并/新壳替换**：收编 630 处 `this.ctx.controllers.*` 跨控制器互调网；统一 Local/Remote 会话流程；淘汰 Host 侧首帧磁盘快照/多余证据；统一 4 种翻页模式（BookTurn / Flat / Continuous / None）的**业务结算出口**并保留原生帧展示/落盘/取消各自确认时点；独立保留 TTS 听书会话（3,881L）与阅读时长网关。目标 ~10,000～13,000 行。 |
