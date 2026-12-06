# 02. HarmonyOS 真机适配行为保留清单

> **定位**：对照 [subtractive-convergence-plan-20261204.md](file:///Users/minliny/Developer/Reader/Reader-Core/docs/architecture/subtractive-convergence-plan-20261204.md) 第三节准入要求，登记 HarmonyOS 现役代码承载的**外部必须保住的真机适配行为**。  
> **红线**：只保留“行为表现与边界约束”，不把臃肿的历史实现方式（如 TS 手算坐标、7 控制器互调网）当作保留行为；P1–P3 每次删改必须逐项核对本表。

---

## 一、TTS 音频焦点、`AVSession` 与后台播控

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-TTS-01** | 系统 TTS 与在线 HTTP TTS 双引擎路由、引擎降级与中断恢复（来电/闹钟/外放拔出中断后焦点让出与恢复） | [HarmonyTtsHostRouter.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/HarmonyTtsHostRouter.ts)、[HarmonySystemTtsHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/HarmonyHttpTtsHost.ts) 等 `platform/tts/` 11 文件 | OHOS `AVSession`、音频焦点租约与 ArkTS 后台能力链有平台特有约束 | `test-host.mjs`（TTS 域）、`J9` VM 旅程、真机播控验证 |
| **DEV-TTS-02** | `AVSession` 元数据更新、锁屏/控制中心播控指令回调及后台长时任务保活 | [HarmonyTtsMediaSession.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/HarmonyTtsMediaSession.ts)、[HarmonyTtsBackgroundSession.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/HarmonyTtsBackgroundSession.ts)、[ReaderTtsAudioSessionLease.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/ReaderTtsAudioSessionLease.ts) | 后台切前后台保活与系统媒体中心联调已在真机磨合 | `J9`、`ttsAuditionReports`、真机锁屏播控 |
| **DEV-TTS-03** | HTTP TTS 引擎凭据安全存储（不落明文配置）与 TTS 隐私授权门禁（未授权前禁止静默请求/发送正文至在线引擎） | [ReaderTtsCredentialStore.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/tts/ReaderTtsCredentialStore.ts)、[ReaderTtsPrivacyPreferences.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderTtsPrivacyPreferences.ts) | 鸿蒙应用市场隐私合规红线 | `tests/detail-reading/tts-config-admission.test.ts` |

---

## 二、网络路由、代理/PAC、WebDAV、DNS Pin、ArkWeb 质询与分片 Cookies

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-NET-01** | `HttpExecuteHost` 在 `rcp` 会话池之外保留对 6 类实况场景的兜底与串行化：WebDAV 内网源（`isWebDavLanAddress`）、自定义 HTTP 动词、`responseMaxBytes` / `binarySink` 字节上限、非 `CONNECT`/`TRACE` 约束、系统代理（`systemProxy` + HTTPS PAC scheme）、以及活跃自定义 DNS pin | [HttpExecuteHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/HttpExecuteHost.ts#L830-L855)、[NetworkRoutePolicy.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/NetworkRoutePolicy.ts) | P3 网络单栈化尾项前，API 23 `rcp` 对全部 6 类场景真机等价性尚未全部签认 | `tests/network/`（含 `http-rcp-and-route-policy.test.ts`）+ 真实设备代理/弱网取证 |
| **DEV-NET-02** | `RcpSessionPool` 会话关闭/重置后的重建与取消保护（31606e5a1 新增流式响应截断与状态码预检） | [HttpExecuteHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/HttpExecuteHost.ts#L906-L955) | 避免复用已销毁 `rcp.Session` 崩溃或大响应 OOM | `http-rcp-and-route-policy.test.ts` |
| **DEV-NET-03** | 隐藏 ArkWeb 执行书源脚本、人机质询页识别与无干扰资源捕获 | [ArkWebExecutor.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/ArkWebExecutor.ts)、[ArkWebExecutionHost.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/ui/platform/ArkWebExecutionHost.ets) | ArkWeb 生命周期、无头执行与挑战识别属鸿蒙特有 | `J12`/`J13`、书源登录与探测回归 |
| **DEV-NET-04** | Cookie 在 `AssetStore` 长度上限下的分片加密存储、信封解析与 ArkWeb Cookie 镜像同步 | [CookieSessionStore.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/CookieSessionStore.ts)、[CookieSecurityPolicy.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/network/CookieSecurityPolicy.ts) | `AssetStore` 单条字节上限属 OHOS 系统限制 | `tests/network/` |

---

## 三、大图解码限额、正文图片与磁盘缓存

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-IMG-01** | 漫画与正文图片按编码格式（JPEG/PNG/WebP）与分配等级（`scanline` / `pngInterlaced` / `fullFrame`，其中 **WebP 强制要求 `fullFrame`**）做严格尺寸/像素内存准入，防超大图 OOM | [ReadingBodyImageHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/reading-resources/ReadingBodyImageHost.ts#L580-L587)、[MangaImagePlatform.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/reading-resources/MangaImagePlatform.ts#L33-L37) | 鸿蒙 ImageKit 内存上限与 Core `decodeProfile` 语义已对齐 | `test-host.mjs`（manga / downloads 域）、`J6` VM 旅程 |
| **DEV-IMG-02** | 图片有界磁盘缓存（不得另建 `device_aux.db` 或 `@ohos.data.relationalStore`）与退出阅读会话时按正确顺序释放图片原生资源（先停绘制消费再释放 PixelMap/缓存引用） | [ReadingImageDiskCache.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/reading-resources/ReadingImageDiskCache.ts)、[ReaderRuntimeImageResources.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderRuntimeImageResources.ts)、[ReaderChapterSessionController.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets#L425-L440) | P2（4C）重构绝对不可破坏销毁释放顺序 | 阅读图章退出/切换真机与 Host 回归 |

---

## 四、折叠屏、多窗、接续、握姿、智感手势与 HDS 材质

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-WIN-01** | 窗口模式切换（全屏/悬浮/分屏）、折叠屏展开态/宽窄断点自适应布局、安全区与系统状态栏写确认 | [ReaderWindowCoordinator.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderWindowCoordinator.ts)、[ReaderWindowChromeCoordinator.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderWindowChromeCoordinator.ts) | 重建双端尚未覆盖折叠屏/多窗与系统栏写确认 | `J4`/`J10`/`J11`、不同尺寸/profile VM 维度验证 |
| **DEV-WIN-02** | 应用接续状态保存与恢复、握姿识别与智感隔空翻页手势订阅/释放 | [ReaderContinuationState.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderContinuationState.ts)、[HarmonyReaderGrip.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/interaction/HarmonyReaderGrip.ets)、[HarmonySmartGestureHost.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/platform/interaction/HarmonySmartGestureHost.ets) | 鸿蒙独有硬件与接续能力 | 真机手势/接续验证 + 编译态接入 |
| **DEV-WIN-03** | HDS 实时模糊与非实时模糊自适应材质策略（含低端/省电/无障碍降级） | [ReaderSurfaceMaterial.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/ui/surfaces/ReaderSurfaceMaterial.ets)、[HarmonyCapabilityPolicy.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/common/HarmonyCapabilityPolicy.ts) | `@kit.ArkUI` `uiMaterial` 与真机材质渲染表现 | `J8`/`J11` 视觉核对 |

---

## 五、3D 翻页 `XComponent`、原生文本测量与翻页时序

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-RND-01** | C++ 3D BookTurn 仿真翻页 `XComponent` 渲染、纹理截取与 NAPI 生命周期同步（禁止前后台/销毁悬空指针） | `entry/src/main/cpp/bookturn/`、[BookTurnNativeBridge.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/BookTurnNativeBridge.ets)、[BookTurnTextureCapture.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/BookTurnTextureCapture.ts) | 仅 HarmonyOS 具备 C++ 3D 翻页引擎 | `tests/cpp-bookturn`、`J4`/`J10` |
| **DEV-RND-02** | 原生段落测量/物理分页与字体/繁简加载时序（含用户自定义字体注册） | [ReaderNativeParagraph.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderNativeParagraph.ets)、[ReaderReadingMeasurementNative.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderReadingMeasurementNative.ets)、[ReaderCustomFontHost.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderCustomFontHost.ts) | ArkUI 缺乏等价 `CoreText`/`StaticLayout` 同步排版原语 | `J4`/`J11`、阅读排版回归 |
| **DEV-RND-03** | 四种翻页模式（BookTurn / Flat / Continuous / None）各自的“原生帧展示完成 / 进度落盘 / 手势取消回弹”确认时点与 AutoPage 定时翻页 | [ReaderPageChromeAndContinuousController.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderPageChromeAndContinuousController.ets)、[ReaderAutoPageCoordinator.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/ui/ReaderAutoPageCoordinator.ts) | P2（4C）统一结算边界时，绝不能抹掉帧呈现/落盘/取消三种物理确认时点 | `J4`/`J10`、`test-host.mjs` |

---

## 六、ArkUI 输入法焦点恢复、热区与无障碍

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-UI-01** | 目录内搜索框等场景在自定义浮层切换时的 `TextInput` 焦点与软键盘（IME）恢复语义 | [ReaderSearchField.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/ui/controls/ReaderSearchField.ets) | P3 简化 `ReaderSearchField` 时不可把 IME 焦点修复一起删掉 | `J3`/`J11` 搜索与目录交互 |
| **DEV-UI-02** | 最小 44vp/可点击 `responseRegion` 热区与关键测试节点稳定 ID（供 VM 无障碍树定位） | [ReaderActionAccessibility.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/ui/controls/ReaderActionAccessibility.ets)、[vm-journey-cases.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/lib/vm-journey-cases.mjs) | 删改控件 ID 或热区会直接打断 VM 旅程验收 | `vm-journeys.mjs --all` |

---

## 七、系统迁移、启动故障恢复与保数据升级排空

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-DAT-01** | `BackupExtensionAbility` 系统克隆/备份导出与恢复兼容 | [ReaderBackupExtensionAbility.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/backup/ReaderBackupExtensionAbility.ets)、[ReaderAtomicSnapshotFile.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderAtomicSnapshotFile.ts) | HarmonyOS 是唯一承载线上存量用户数据的生产端 | 系统迁移测试 + `J14` |
| **DEV-DAT-02** | 启动存储损坏/恢复页动态路由（`main_pages.json` 注册页）正常拉起 | [pages/ReaderStartupRecovery.ets](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/pages/ReaderStartupRecovery.ets)、[main_pages.json](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/resources/base/profile/main_pages.json) | 无静态 `import`，按引用图扫描极易误删 | 启动恢复验证 |
| **DEV-DAT-03** | 任何历史持久化日志/Preferences 退场时的升级排空（先核对/补交未决记录，确认无未结算状态后再归档清理） | [ReadingSessionProgressOwner.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts)、[WebDavRestoreAnchor.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/sync/application/WebDavRestoreAnchor.ts) | 遵守 ADR-0002 保数据红线 | `stage2a-durability-regressions.test.ts`、`reading-progress-three-state.test.ts` |

---

## 八、远程 VM 核心旅程同包验收钩子与 CI 影响面门禁

| 编号 | 必须保留的真机行为 | 现有源码锚点 | 为何双端重建无法替代 | 验收入口 |
| :--- | :--- | :--- | :--- | :--- |
| **DEV-VM-01** | 签名候选包 `io.reader.minliny` 上受控激活公开样本与远程 VM 旅程（`J1`–`J14`）及 `empty-sources` 等 fixture 开关；`l0` 默认配置文件下非测试环境绝不暴露 `discover`/`sync` 扩展面板 | [ReaderProductScope.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderProductScope.ts)、[ReaderPublicFixtureScope.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/common/diagnostics/ReaderPublicFixtureScope.ts)、[ReaderPublicFixtureBridge.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/app/ReaderPublicFixtureBridge.ts) | 同包 `vm-journeys.mjs` 与 `tools/reader-control-device-probe.mjs` 硬依赖 | `scripts/vm-journeys.mjs` |
| **DEV-VM-02** | P3 剥离 `LayoutInvariantNativeAudit.ts`（**须待 P2/4B 真机与 VM 签认通过后执行**）时，必须同步修改 `run-impact-checks.mjs` 中的设计契约路径与域映射，避免 CI 断裂 | [scripts/ci/run-impact-checks.mjs](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/scripts/ci/run-impact-checks.mjs#L42-L50) | CI 硬编码引用该路径 | `run-impact-checks.mjs` |
