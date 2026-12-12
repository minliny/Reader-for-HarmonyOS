# HarmonyOS 开发与交付脚本

从任意目录使用 Node.js 执行这些入口。脚本按自身位置定位仓库，不依赖用户目录、macOS 应用目录或当前工作目录。

| 入口 | 用途 |
| --- | --- |
| `node scripts/toolchain-info.mjs` | 只读显示工具发现结果；不会输出签名材料或密码 |
| `node scripts/test-host.mjs --help` | 查看 Host 测试域和 `--all`、`--domain`、`--changed-from` 用法 |
| `node scripts/vm-journeys.mjs --help` | 使用已验签和已部署的远程 VM 候选运行原生旅程 |
| `node scripts/deveco-build.mjs` | DevEco 原生增量 debug 构建，复用项目签名准入与产物复验；可透传 Hvigor 参数 |
| `node scripts/hap-pipeline.mjs --help` | 不可变交付 HAP、复验、精确目标检查与保数据安装的唯一入口 |
| `node scripts/test-toolchain-portability.mjs` | 不构建 HAP、不访问设备的工具发现与执行策略回归 |

脚本路径以本仓根目录为基准。工作区根目录调用示例：

```text
node Reader-for-HarmonyOS/scripts/toolchain-info.mjs
node Reader-for-HarmonyOS/scripts/deveco-build.mjs
node Reader-for-HarmonyOS/scripts/hap-pipeline.mjs build --class iteration
```

DevEco 原生 Build/Run 会先核对当前 Core 提交、dirty 状态、输入快照和 Native/SDK 配套。Core 提交或内容变化、或本地 Native 包缺失时，复用 Core 的构建入口按需重建并事务同步；仅 Host 配套落后时只同步，输入已匹配时直接复用。嵌套构建借用同一资源租约，失败仍停止，损坏证据和未知错误不会被自动放过。打包完成后再次核对实际 HAP 内的 Native 身份。首次刷新需要已安装的 Rust/Cargo 和对应宿主 SDK；Bun 仅在显式选择需要它的 Host/SDK probe 时要求，不作为普通 Native 刷新的前置。GUI 的工具搜索保留已有 PATH 优先级，并补充标准 `CARGO_HOME/bin`、`BUN_INSTALL/bin` 位置。

HAP 构建只执行产物构建与校验，嵌入式业务回归记为 `NOT_RUN`。按变更选择 Core 契约、Host 领域或远程 VM 旅程。需要完整回归时，使用变更记录明确要跑的三轨范围。历史 HAP 仍依据原 manifest 与档案内证据复验。[检查场景与入口](../../GATE_INDEX.md)

## 工具配置

优先使用单项工具环境变量，再使用显式安装目录、项目 `local.properties` 中的 `sdk.dir` / `hwsdk.dir`、平台常见安装位置和 `PATH`。显式设置无效会直接报错，不会静默切换 SDK。SDK 可指向 `openharmony`、包含 `openharmony` 的目录、含 `default/openharmony` 的 SDK 安装目录，或版本化 SDK 目录。

| 环境变量 | 含义 |
| --- | --- |
| `READER_DEVECO_HOME` / `DEVECO_HOME` | DevEco 安装目录；macOS 可填 `.app` 或其 `Contents` |
| `READER_HARMONY_SDK_HOME` / `HARMONY_SDK_HOME` / `DEVECO_SDK_HOME` / `OHOS_SDK_HOME` | HarmonyOS SDK 安装目录 |
| `HVIGORW`, `OHPM`, `HDC` | 对应工具文件或 `PATH` 命令名；Hvigor 可直接指定 `hvigorw.js` |
| `READER_NODE` / `NODE` / `NODE_HOME` | 工具 Node 可执行文件／安装目录；否则优先使用 DevEco 捆绑 Node，再查 `PATH` |
| `READER_ETS_LOADER_ROOT` | ETS loader 目录 |
| `READER_HVIGOR_PLUGIN_PACKAGE` | 官方 Hvigor OHOS plugin 的 `package.json` |
| `JAVA` / `JAVA_HOME` | Java 可执行文件／JDK 根目录 |
| `HAP_SIGN_TOOL`, `NATIVE_STRIP_TOOL` | HAP 验签 JAR、LLVM objcopy |
| `OPENSSL`, `UNZIP` | 已安装的 OpenSSL 与 Info-ZIP unzip 命令；默认从 `PATH` 发现 |
| `HVIGOR_SHARED_TOOLS` / `HVIGOR_USER_HOME` | 已准备的 Hvigor wrapper tools／用户目录 |
| `CARGO_TARGET_DIR` | Core 构建输出根目录。显式值优先，相对路径以 Core 仓根目录为基准 |
| `CARGO_BUILD_BUILD_DIR` | Core 中间文件的显式目录。默认按 Core 检出划分，保留调用方的显式设置 |
| `READER_WSL_CARGO_TARGET_DIR` | Windows `deliver-local` 的 WSL 启动环境覆盖，仅在 Windows 环境未设置 `CARGO_TARGET_DIR` 时使用 |
| `SCCACHE_CACHE_SIZE` | 保留显式上限，本机默认 `3G`，CI 默认 `10G` |
| `READER_LOCK_DIR` | 跨进程锁根目录，默认使用宿主系统临时目录；所有协作进程须使用同一配置 |
| `READER_NATIVE_SYNC_KEEP_RUNS` | Native 同步完成后按目录 mtime 保留的备份数，默认 `3`，必须是正整数 |
| `READER_STORAGE_DEPLOYMENT_DIR` | 覆盖外部存储准入的备份目录，多个工作树可指定同一目录 |
| `READER_STORAGE_DEPLOYMENT_KEEP_RUNS` | 已完成和未完成的非活跃存储备份分别保留的份数，默认各 `2`，必须是正整数 |
| `READER_HDC_SERVER_KEY` | HDC server 端点；目标仍必须通过 CLI 明确指定 |
| `READER_HARMONY_SIGNING_PROFILE` | 私有签名配置路径；默认仍在本仓忽略的 `.reader-local/signing` 内 |

Windows 的 `.exe`、`.cmd`、`.bat` 按平台发现，工具 Node CLI 直接由配置／发现的 Node 启动，pipeline 内部子脚本继续使用当前 Node。批处理入口仅接受普通构建参数与路径，拒绝 shell 控制／展开语法；需要特殊字符路径时指定工具的 Node `.js` 入口。Windows 私有签名配置和 pipeline 会话检查文件 ACL，Unix 使用原有私有权限检查。证书、包名、Profile、精确目标、保数据与证据门禁保持有效。

Native、存储检查器和 Host `reader-cli` 使用 Core 所维护的同一 Cargo 目录解析器。解析器优先读取 `CARGO_TARGET_DIR`，其次读取 Cargo 的 `build.target-dir` 配置。未配置时，链接工作树复用 Core 主检出的 `target/`，独立检出使用自身的 `target/`。Host 构建传入最终产物目录和中间文件设置，Cargo 按 Core 检出展开 `intermediate/{workspace-path-hash}`。Windows 本地交付在同一 WSL 发行版里解析和构建。若 Core 检出位于 Windows 挂载盘且无显式目录或 Cargo 配置，产物落在 WSL 用户目录的 `~/.cache/reader-cargo-target`。Windows 侧用 WSL 共享路径读取 Native 产物。

Host 测试读取 Cargo 元数据定位相邻 Core 的中间产物，校对 `reader-cli` 的 SHA-256，并通过 `core.info` 核对当前提交。会话和备份身份检查执行已验证的临时副本。版本或字节不匹配时，按报错中的命令为该检出重建。

平台候选目录只是自动发现的备选，不要求在固定目录安装。脚本可配置不表示所有厂商 SDK 都支持该宿主：缺少相应平台的 DevEco、SDK、原生库或外部工具时会明确报告缺失项。Windows/Linux 的实际构建与安装仍需在对应宿主验证，本机回归不替代这些证据。

SDK priority is `READER_HARMONY_SDK_HOME` → `HARMONY_SDK_HOME` → `DEVECO_SDK_HOME` → `OHOS_SDK_HOME`, then `local.properties` and discovered Studio SDKs. The shared environment contract is generated from Core and checked by workspace sync; this local copy keeps standalone Host source tools independent. HAP/IDE Native admission requires the canonical adjacent Core and Host workspace; Reader-UI is required only by explicitly selected checks that consume it. `READER_CORE_ROOT`, `READER_HARMONY_ROOT`, `READER_UI_ROOT` may identify the same real checkouts but cannot redirect full gates to unrelated repositories.

Core gate receipts are validated and their stage logs copied only when `--core-gate-receipt <receipt.json>` is explicitly supplied. An absent receipt remains `NOT_RUN`; missing complete Host/Core evidence keeps `acceptanceEligible: false`, including when the requested class is `acceptance`. The build does not generate missing full-suite evidence automatically. HAP resources include an explicit font/license list whose bytes are checked inside each package. `.reader-artifacts/hap-attempts/` keeps the five latest completed build attempts with their redacted stage logs. Attempts without a valid terminal receipt are left for manual diagnosis.

Native sync marks successful replacements in `.reader-local/native-sync/sync-*/sync-complete.json` before pruning older completed backups. A legacy directory is eligible when its preflight receipt matches the stage, all staged inputs have been consumed, and the expected previous inputs are still present. Indeterminate directories are left for manual inspection.

外部存储准入默认将备份写入 HarmonyOS 主检出的 `.reader-local/storage-deployment/`。Git 链接工作树共享该目录，独立检出使用自身目录。在 WSL 中，如果当前检出或主检出位于 `/mnt/<drive>/`，默认改用 Linux 文件系统上的 `~/.local/share/reader-storage-deployment/`。当主检出位于 Linux 文件系统、链接工作树位于挂载盘时，链接工作树仍使用这个 WSL 目录，主检出继续使用自己的 `.reader-local/`。显式设置的 `READER_STORAGE_DEPLOYMENT_DIR` 优先，可为该布局指定统一目录。

SQLite 生成准入库后即移除临时工作 DB、WAL 和 SHM。采集期间，准入库和事实数据一同留在隐藏的暂存目录，供最后一次复核使用。采集器释放时清理 `analysis/`，并原子发布其余数据，再写出本次成功回执。发布失败时继续保留暂存数据，错误会给出其路径。

开始采集和发布备份后均检查保留上限。已完成备份按 `snapshot.json` 时间排序，未完成备份按目录时间单独限额。刚发布的备份占用相应类别的一个名额，并在本轮清理中保留。若有其他活跃或无法核实的 HDC 租约，本轮跳过历史清理，以保护仍由旧版工作树使用的备份。协作进程须使用相同的 HDC 租约根目录。

已保留的历史已完成备份会清理残留 `analysis/`，并保留 `raw/`、`backup.json` 和 `snapshot.json`。新备份在传输前写入私有 `capture.json`，标明本次 UUID 和应用。崩溃后遗留的备份结构经核实后计入同一上限，含有效归属回执但备份回执缺失或截断的采集视为未完成。旧备份须核对 `raw/` 文件的 SHA-256 与原回执后才计入清理限额。缺少可核实归属的旧目录及未知结构继续保留供检查。

`.reader-artifacts/hap/<runId>/vm-journeys*` 和独立的 `.reader-artifacts/vm-journeys/` 保存旅程截图、原生布局 JSON、回执和命令 JSONL。巡检索引及回执引用这些资料，HAP 淘汰时只回收经 manifest 核验的安装包，继续保留旅程资料和 `manifestAndEvidencePreserved` 回执。

For local VM inspect/install, supply `--vm-log <current-emulator.log>` from the operator-confirmed current instance. The remote VM route may omit this log and records `guest-only` evidence. A supplied VM log is checked for the current Guest OS boot marker and subsequent signs of instability. All targets require completed boot, stable boot identity and stable SceneBoard across observations before any Bundle Manager operation. Interaction acceptance is verified separately.

For physical user-build phones that explicitly deny the kernel boot-ID read,
the controller checks Toybox's UTC boot time and all six init boot milestones
across a real two-second observation, with advancing guest time and stable
SceneBoard. The receipt identifies this as `physical-boot-milestones-v1`, not
a kernel UUID. Missing, malformed or changing observations stop deployment.
