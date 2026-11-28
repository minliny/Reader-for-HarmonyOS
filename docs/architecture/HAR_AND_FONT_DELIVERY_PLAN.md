# HarmonyOS HAR 与正式字体交付方案

## 本轮范围

本轮在 `perf/harmonyos-har-and-font-delivery` 独立分支中落地一个没有产品语义变化的纯合同 HAR。字体文件、字体选择、字体加载时序、许可证文件和现有 `DEV --lean-fonts` 行为保持原样。正式包字体减重仍需产品决策后另行实施。

基线为 HarmonyOS `e6d71d6b`（`origin/main`）。主工作树的并行改动没有复制或修改。

## HAR 拆分蓝图与已实施边界

`entry/src/main/ets/platform/contracts/` 中的 8 个模块只包含跨 Host、平台适配和纯策略使用的类型、常量和纯函数，不依赖 ArkUI、EntryAbility、资源或业务 feature。它们已移动到 `foundation-contracts` HAR 的 `src/main/ets/contracts/`，公开入口为 `foundation-contracts/Index.ts`。

- `ReadingOfflineContract`
- `ReaderSmartGesturePolicy`
- `ReaderTtsPlaybackRates`
- `ReaderOnlineTtsProfile`
- `ReaderTtsHostContract`
- `ReaderKeyboardShortcuts`
- `ReaderShareHostContract`
- `ReaderTtsVoiceContract`

Entry 侧原路径保留为兼容重导出层。业务模块和平台适配的相对路径不变，因此本轮没有大规模路径替换。Entry 依赖 `@reader/foundation-contracts` 的本地 HAR，根构建模块声明、OHPM lockfile、Node TS 测试 loader 和 HAP `BUILD_INPUTS`/`DEPENDENCY_INPUTS` 均已同步。

依赖方向为 `entry -> foundation-contracts`。HAR 不导入 Entry、业务 feature、资源、Core 或平台 API。后续可以在相同边界上拆 `ui-foundation`，但本轮不把 ArkUI 组件、字体加载器或资源移入 HAR，避免引入产品渲染和资源所有权风险。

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

## 待决的字体策略

### B1 按需下发

保留基础阅读字体内置，将其余字体放入版本化资源包。下载入口必须绑定来源、SHA-256、长度和许可证版本，写入应用受控目录后再注册字体。离线时仅使用已完成 receipt 的字体，下载失败回退到明确的内置字体并保留用户选项。许可证文件仍需随正式包或可审计资源包交付。需要新增下载、取消、断点、损坏重试、目录迁移和离线验收，因此不随本轮 HAR 提交。

### B2 字集子集化

按正式支持的文本语料生成可复现子集，保留基础拉丁、标点、通用规范汉字和产品 UI 必需符号，注册前验证 cmap 覆盖率。缺字必须回退到完整内置字体或 HarmonyOS Sans，不能把缺字显示为 tofu。每个子集需要生成源版本、字符集摘要、许可证映射和视觉回执。B2 仍需要逐字体语料确认，不能仅按文件体积替换。

两种方案都需要产品确认离线可用范围和缺字体验。本轮保留完整字体和 `--lean-fonts` DEV 迭代能力，未修改 `RC`/`REL` 资源门禁。

## 需要补齐的验证

- 已完成源码静态盘点、HAR 依赖接线、OHPM local lockfile 生成和纯 Node 测试 loader 接线。
- 待执行 `node scripts/test-host.mjs --all`、`node scripts/test-toolchain-portability.mjs` 和 `node --test scripts/lib/*.test.mjs`。
- HAP iteration build/verify 需要可用 DevEco/Hvigor 和当前私有签名材料。缺少签名私钥或工具链时保持 `NOT_RUN`，不使用其他证书，不清理应用数据。
- VM、真机、字体视觉、B1/B2 产品验收均保持 `NOT_RUN`。
