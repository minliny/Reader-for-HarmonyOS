# HarmonyOS 交付工具索引

本目录收录 HarmonyOS Host 的构建、验包、证据采集、资产生成与供应链工具。全部脚本用仓库内 Node（或 Python / C）直接运行，不依赖 npm scripts；CI 不自动调用本目录脚本。

## 主入口

| 入口 | 用途 |
| --- | --- |
| `node scripts/hap-pipeline.mjs --help` | 构建、验包、检查目标及保数据安装 |
| `node scripts/test-host.mjs --help` | Host 纯 TypeScript 测试按领域选择 |
| `node scripts/vm-journeys.mjs --help` | 使用已部署的远程 VM 候选执行原生旅程 |
| `node tools/reader-hdc-preflight.mjs --help` | 通过共享 HDC 租约诊断精确目标的就绪状态 |
| `node tools/check-message-entrypoints.mjs --check` | 校验 `message-entrypoints.json` 与源码入口一致 |

交付工具通过 `scripts/lib/harmony-toolchain.mjs` 查找 SDK 及本机工具。明确指定 SDK 时使用 `READER_HARMONY_SDK_HOME`，单项工具覆盖、签名和 Native 配套规则见[构建脚本说明](../scripts/README.md)。ZIP 和 OpenSSL 可以通过 `UNZIP` 和 `OPENSSL` 指定。

## 构建、验包与版本证据

| 文件 | 用途 | 调用 |
| --- | --- | --- |
| `reader-build-tools.mjs` | 校验 / 安装 Hvigor、OHPM、SDK 工具链 | 被 `scripts/hap-pipeline.mjs`、`scripts/ci/build-unsigned-hap.sh` 调用；`--install`、`--profile` |
| `reader-signing-authority.mjs` | 读取并校验签名材料与证书权威 | 库模块，被 `scripts/hap-pipeline.mjs` import |
| `generate-build-provenance-manifest.mjs` | 生成 Core/Native 构建来源清单 | 被 `scripts/hap-pipeline.mjs` 调用 |
| `verify-bundled-test-book-sources-live.mjs` | 校验随包测试书源与在线记录一致 | 被 `scripts/hap-pipeline.mjs` import / 子进程调用 |
| `hap-contract-evidence-policy.json` | HAP 契约证据策略输入 | 被 `scripts/hap-pipeline.mjs` 读取 |
| `message-entrypoints.json` | 消息入口显式登记表 | 由 `check-message-entrypoints.mjs` 校验 |

## HDC 租约与设备探测

| 文件 | 用途 |
| --- | --- |
| `reader-hdc-lease.mjs` | 共享 HDC 租约、server/target 解析（库 + CLI） |
| `reader-hdc-preflight.mjs` | 只读就绪诊断，退出码 `0` READY / `1` NEEDS_ACTION / `2` STOP / `3` 用法错误 |
| `reader-hdc-foreground.mjs` | 前台应用租约辅助 |
| `reader-control-device-probe.mjs` | 阅读控制栏设备探针 |

### HDC 就绪检查

`reader-hdc-preflight.mjs` 只读取就绪证据。执行前按[路由、直连与恢复](../../.agents/skills/reader-harmonyos-hap-pipeline/references/lan-hdc-connection.md)核对两段路由、准确 server 和 target。远程 VM 使用 `192.168.1.10:8710` 和实际发现的目标。

```text
node tools/reader-hdc-preflight.mjs \
  --hdc <absolute hdc path> \
  --target <exact target> \
  --server-key 192.168.1.10:8710 --json
```

检查依次核对输入、server TCP 可达性、适用的本地监听者与代理环境、目标和 server 一致性、租约下的 `checkserver` 和 `list targets -v`，并提示遗留前台租约记录。

## UI 契约与证据采集

| 文件 | 用途 |
| --- | --- |
| `ui-contract/collectors/harmonyos/transport.mjs` | 探针传输（被 `scripts/vm-journeys.mjs` 等 import） |
| `ui-contract/collectors/harmonyos/candidate-evidence.mjs` | 候选身份与 VM 就绪断言 |
| `ui-contract/collectors/harmonyos/focus-window.mjs` | 焦点窗口分类与锁屏关闭判定 |
| `lib/native-ui-evidence.mjs` | 候选身份、窗口边界与 SHA-256 工具 |
| `lib/tool-environment.mjs` | SDK / 工具环境解析 |

## SVG、主题与视觉资产生成

| 文件 | 用途 |
| --- | --- |
| `sync-svg-assets.mjs` | 同步并校验主题 SVG 资产 |
| `svg-provenance.config.mjs` | SVG 来源、组件与配方配置 |
| `theme-svg-variants.json` | 主题 SVG 变体清单 |
| `generate-theme-icons.mjs` | 生成主题图标变体（调用 `generate-theme-registry.mjs`、`sync-svg-assets.mjs`） |
| `generate-theme-registry.mjs` | 生成主题注册表 |

## 测试夹具与第三方源码

| 文件 | 用途 |
| --- | --- |
| `fixtures/manga-orientation/generate.py` | 生成方向/EXIF goldens（Pillow 11.3.0） |
| `fixtures/manga-graphics/` | 漫画图形夹具与 provenance |

`vendor/aosp-brightness/` 保存随包 AOSP 亮度组件源码与说明，对应许可在 `entry/src/main/resources/rawfile/licenses/aosp-brightness/`。

## 已退役

| 文件 | 退役依据 |
| --- | --- |
| `migrate-theme-consumers.cjs`（82 行） | 一次性主题调色板迁移工具，已于 tech-debt-20261127 Track A 删除。 |
| `diagnose-storage-admission.mjs` 等 39 个零调用/一次性工具及重复包装 | 含已退役存储准入诊断栈、旧字体打包器、一次性单源补丁、手工诊断与视觉夹具生成器等，零活跃 CI/交付调用方，于 `chore/batch4-tooling-cleanup` Cut 1A 清理（保留 SVG/主题资产同步脚本及活跃构建/HDC/VM 工具）。 |
