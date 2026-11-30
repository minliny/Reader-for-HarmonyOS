# HarmonyOS HAR 与正式字体交付方案

## 本轮范围

本轮在 `perf/harmonyos-har-and-font-delivery` 独立分支中落地一个没有产品语义变化的纯合同 HAR。字体文件、字体选择、字体加载时序、许可证文件和现有 `DEV --lean-fonts` 行为保持原样。正式包字体减重仍需产品决策后另行实施。

基线为 HarmonyOS `e6d71d6b`（`origin/main`）。主工作树的并行改动没有复制或修改。

## HAR 拆分蓝图与已实施边界

`entry/src/main/ets/platform/contracts/` 中的第一批 8 个模块只包含跨 Host、平台适配和纯策略使用的类型、常量和纯函数，不依赖 ArkUI、EntryAbility、资源或业务 feature。它们已移动到 `foundation-contracts` HAR 的 `src/main/ets/contracts/`，公开入口为 `foundation-contracts/Index.ts`。阶段 1 CI 全绿后，第二批 9 个零环纯逻辑模块也按同一边界进入 HAR，共 17 个模块、761 行。

- `ReadingOfflineContract`
- `ReaderSmartGesturePolicy`
- `ReaderTtsPlaybackRates`
- `ReaderOnlineTtsProfile`
- `ReaderTtsHostContract`
- `ReaderKeyboardShortcuts`
- `ReaderShareHostContract`
- `ReaderTtsVoiceContract`

第二批模块及当前实现行数如下。

- `ReaderWidthClass`（18 行）
- `ReaderLayoutTokens`（8 行）
- `ReaderSelectGeometry`（30 行）
- `ReaderSearchControlGeometry`（48 行）
- `ReaderHeaderMetrics`（30 行）
- `ProductMotionTiming`（34 行）
- `MotionTimeline`（54 行）
- `MotionPointTrack`（21 行）
- `ReaderCoreGatewayTypes`（102 行）

Entry 侧原路径保留为兼容重导出层。业务模块和平台适配的相对路径不变，因此本轮没有大规模路径替换。Entry 依赖 `@reader/foundation-contracts` 的本地 HAR，根构建模块声明、OHPM lockfile、Node TS 测试 loader 和 HAP `BUILD_INPUTS`/`DEPENDENCY_INPUTS` 均已同步。

依赖方向为 `entry -> foundation-contracts`。HAR 不导入 Entry、业务 feature、资源、Core 或平台 API。`ReaderWindowMetrics`、生成的 `ReaderAppColors` 和带有 feature 类型导入的 `LocalReadingFlowTypes` 仍保留在 Entry，待各自的生成链和依赖边界单独收敛后再评估。本轮不把 ArkUI 组件、字体加载器或资源移入 HAR，避免引入产品渲染和资源所有权风险。

## 字体盘点

`entry/src/main/resources/rawfile/` 当前有 15 个字体文件，共 154,380,156 bytes，许可证随包保留。

| 文件 | 字节 |
| --- | ---: |
| `SarasaMonoSC-Regular.ttf` | 25,541,448 |
| `NotoSansSC-VF.otf` | 15,054,748 |
| `NotoSerifSC-Regular.ttf` | 14,854,712 |
| `NotoSerifSC-Bold.ttf` | 14,853,692 |
| `LXGWWenKaiGBLite-Regular.ttf` | 14,116,284 |
| `LXGWWenKaiLite-Regular.ttf` | 13,872,424 |
| `ZhuqueFangsong-Regular.ttf` | 8,824,084 |
| `NotoSansSC-UIBold.otf` | 7,791,444 |
| `ReaderMangaSans650.otf` | 7,737,684 |
| `NotoSansSC-UIRegular.otf` | 7,715,508 |
| `ReaderMangaSans600.otf` | 7,713,748 |
| `NotoSansSC-UIMedium.otf` | 7,709,456 |
| `ReaderMangaSans550.otf` | 7,708,476 |
| `ReaderMangaSans900.otf` | 6,740 |
| `InterVariable.ttf` | 879,708 |

`ReaderFonts.ets` 通过 `$rawfile` 建立文件映射，并在 `ReaderFontLoadHost` 的 receipt 完成后才允许自定义字体进入渲染。`FONT-SOURCES.txt`、6 份字体许可证和 `scripts/lib/hap-required-resources.json` 共同构成正式包资源合同。它们在本轮没有改变。

## 已选定的字体策略：B1 按需下发（已与 `fonts-pack/` 沙箱方案对齐）

### B1 决策与现状衔接

已选定 **B1（外部化独立字体包 + 按需校验下发 + `HarmonyOS Sans` 回退 + 完整许可证留存）** 替代 `B2` 字集子集化，保留所有可选 CJK 字体的完整字形集。

1. **沙箱外部化基线（已完成）**：`fonts-pack/` 已将 13 个 CJK 字体从 `entry.hap`（`rawfile/`）剥离为独立 `fonts-pack`（仅保留 `InterVariable.ttf` 与 `ReaderMangaSans900.otf` 及全部许可证文件留在 `entry/src/main/resources/rawfile/`），并由 `ReaderFonts.ets` 探测 `<filesDir>/fonts/`，缺失时通过 `markReaderFontFallbackReady` 回退到 `HarmonyOS Sans`。
2. **版本化远程清单合同（PR #55）**：[`ReaderFontPackManifest.ts`](../../entry/src/main/ets/platform/fonts/ReaderFontPackManifest.ts) 定义 `reader-harmony-font-packs.v1` 清单结构与 13 个按需字体槽位（与 `fonts-pack/fonts-pack.json` 保持 1:1 映射），强制校验 `https://`、单段文件名、64 位小写 SHA-256、字节长度上限与 `HarmonyOS Sans` 显式回退。
3. **下载状态机与协调器（PR #55）**：[`ReaderFontPackCoordinator.ts`](../../entry/src/main/ets/platform/fonts/ReaderFontPackCoordinator.ts) 实现并发去重、进度事件、下载取消清理、校验失败清理、回退保底、启动期已安装字体复验（`hydrateInstalled`）及卸载清理（`remove`），并在失败或离线时保留用户选项同时使用 `HarmonyOS Sans` 回退。
4. **应用私有存储宿主与字体入口（PR #55）**：[`ReaderFontPackStorageHost.ts`](../../entry/src/main/ets/ui/platform/ReaderFontPackStorageHost.ts) 在 `<filesDir>/font-packs/v1/<packVersion>/` 下执行流式 SHA-256 + 字节数 + SFNT 头校验与原子重命名，通过 `loadReaderFontChecked` 注册后再经 [`ReaderFontLoadHost.ts`](../../entry/src/main/ets/ui/platform/ReaderFontLoadHost.ts) / [`ReaderFonts.ets`](../../entry/src/main/ets/ui/foundation/ReaderFonts.ets) 的 `registerVerifiedFontPackUriResolver` 暴露给字体准备路径（并保留 `<filesDir>/fonts/` 与 `HarmonyOS Sans` 回退兼容）。
5. **可复现发布打包与校验器（PR #55）**：[`scripts/package-font-packs.mjs`](../../scripts/package-font-packs.mjs) 读取 `fonts-pack/fonts-pack.json` 与 `rawfile/` 许可证目录，将 13 个按需字体、6 份 OFL 许可证与 `FONT-SOURCES.txt` 打包输出为 `fonts/`、`licenses/`、`manifest.v1.json` 与 `SHA256SUMS.txt` 并支持 `--verify`。

### 远程按需下发上线前提（Cutover Checklist）

由于远端仓库目前尚无托管字体包的 HTTPS Release/CDN（`gh release list` 为空），上线远程按需下发时按以下顺序完成：

1. 运行 `node scripts/package-font-packs.mjs --pack-version <ver> --base-url <https-release-url> --output <dist-dir> --verify`，将产物上传至固定 HTTPS Release/CDN 路径。
2. 在应用启动/设置入口接入真实 HTTPS `FontPackTransportPort` 与 `createReaderFontPackStorageHost(context.filesDir)` 并绑定 `manifest.v1.json` 远端入口。
3. 在远程 HarmonyOS VM / 真机完成冷启动离线 `HarmonyOS Sans` 回退、下载/取消/断网重试、HMAC/SHA-256 拒收及视觉验收后再正式启用远程下载入口。

## 本轮验证

- 已完成源码静态盘点、HAR 依赖接线、OHPM local lockfile 接线和纯 Node 测试 loader 接线。
- `node --test scripts/lib/foundation-contracts-har.test.mjs scripts/lib/hap-sandbox-copy.test.mjs scripts/lib/hap-native-preparation.test.mjs scripts/lib/regular-input-snapshot.test.mjs scripts/lib/app-build-identity.test.mjs` 通过 29/29。
- `node scripts/test-toolchain-portability.mjs` 通过，`node scripts/test-host.mjs --all` 通过 617/617。
- `node tools/generate-theme-registry.mjs --check` 通过。该检查使用临时同级只读仓库别名，未修改主工作树。
- 非 Draft PR #53 的 HarmonyOS CI Run `46227945518` 已通过 `host-fast-checks`、`core-fixture-parity`、`unsigned-hap-build (api26r)` 和汇总 gate。断网 OHPM/Hvigor/HAP 阶段报告 `unsigned-hap-build PASS (73s)`，处于原基线 72–102 秒范围内。
- HAP iteration build/verify、VM、真机、字体视觉和 B1/B2 产品验收仍保持 `NOT_RUN`。本轮没有改动正式包字体资源、字体选择或 `DEV --lean-fonts`。
