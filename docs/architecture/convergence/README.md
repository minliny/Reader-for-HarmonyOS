# Reader for HarmonyOS 架构梳理与减法收敛总纲

> **基线快照（2026-12-06）**  
> - **HarmonyOS**：`refactor/subtractive-wave2` @ `e4909d38e`（`entry/src/main/ets` 689 文件 / **162,115 行** + 生产 `entry/src/main/cpp/bookturn` 10 文件 / **4,651 行** = **699 文件 / 166,766 行**；较 Wave 2 前 `9d517643` 1,189 文件 / 280,841 行已净减 11.87 万行）  
> - **Core**：`refactor/subtractive-wave1` @ `da00b16a`（锁于 `scripts/core-dependency.json`）  
> - **双端现役重建参照**：Android `.worktrees/rebuild-android-m4-20261202` @ `ab24d884`（手写 19,165 行 + 生成 14,721 行 = 33,886 行，dirty WT 已指向 `da00b16a`）；iOS `.worktrees/rebuild-ios-baseline-20261201` @ `87e4819`（手写 26,586 行 + 生成 19,798 行 = 46,384 行，dirty WT 构建回执已指向 `da00b16a`）

---

## 一、阅读顺序：先架构方案，再约束附录，最后定执行排期

在没画出清晰的**目标架构与核心接口**、没把**当前补丁掩盖下的三大总根因**摆到台面之前，谈“先删哪几个目录”必然引起反复质疑。因此本目录以 **Doc 00（总体架构方案）为先导与审批入口**，`01`–`04` 为其输入约束与边界附录：

0. **[ARCHITECTURE_PROPOSAL.md](./ARCHITECTURE_PROPOSAL.md) — 《Reader 总体架构梳理与目标架构方案》（必读主文档）**  
   完整梳理现状拓扑与三大总根因、Core 写权威/回执/Schema/跨端协议方案、HarmonyOS `AppScope` 与平台宿主目标结构、阅读域五组件（`ReadingHostDeps` + `ReadingSessionCoordinator` / `ReadingLayoutEngine` / `ReadingTurnStage` / `ReadingControlOverlay` / `Directory+TTS`）接口草图与三条关键序列图，以及已定案 **ADR-A～ADR-D**。
0b. **[IMPLEMENTATION_PLAN.md](./IMPLEMENTATION_PLAN.md) — 《完整实施方案（16 个 PR 级可执行蓝图）》**  
   将主方案拆解为 `P1a → P1b → P1c`、`P2（4A/4B 并行 + 4C）` 与 `P3` 共 **16 个独立 PR 卡**，含仓库范围、依赖拓扑、门禁命令、两步体量预期与停止红线。
1. [01-asset-classification-and-boundaries.md](./01-asset-classification-and-boundaries.md) — **《资产分类与生死边界清单》**：100% 覆盖 `entry/src/main/ets`（42 个目录）与 `cpp/bookturn`，划清 A 真资产 / B 已收敛域 / C 外围降噪 / D 阅读三子域。
2. [02-device-adaptation-preservation-checklist.md](./02-device-adaptation-preservation-checklist.md) — **《HarmonyOS 真机适配行为保留清单》**：登记外部必须保住的真机行为（TTS 焦点/`AVSession`、网络 `rcp` 6 类绕过与分片 Cookie、大图限额、折叠屏/多窗/握姿/HDS、3D 翻页、IME 焦点、系统迁移与 VM 旅程钩子）。
3. [03-state-authority-and-invariants.md](./03-state-authority-and-invariants.md) — **《状态单一事实源与已实证不变量清单》**：全业务域事实源矩阵、Core↔Host 单边界三级解码契约，以及**区分「表象补丁已合入」与「底层根因仍敞开」的双栏真相表**。
4. [04-target-module-boundaries.md](./04-target-module-boundaries.md) — **《目标模块极简边界设计》**：各域边界参考与阅读三子域（4A / 4B / 4C）拆分边界。

---

## 二、五条执行硬原则

1. **先架构与契约，不给待删胶水层写流水账**：不编写即将退出的 630 处 `ctx.controllers.*` 互调或 `app/composition/` 过渡接口文档。
2. **先治总根因，再按故障密度收敛**：不再“先把精力花在边缘胶水而把最痛的 Core/阅读根因压到最后”；先解决 Core 写权威/回执/Schema 与三端基线分叉。
3. **现阶段不动协议生成器，但补全 vendor 类型与指纹校验**：
   - 先把 `Reader-Core/bindings/harmony/sdk/generated/` 纳入 `entry/vendor/core-harmony/sdk/generated/`，并在 `sync-native`（`scripts/lib/core-dependency-sync.mjs`）比对头部 schema SHA-256 指纹；
   - 解码只在 Core 网关层做一次，新写或重写的模块在网关之上禁止透传 `JsonObject`，按**写入与身份 / 只读投影 / 非业务**三级深度执行运行时校验，并用 **Core 真实 RPC 派发样例**回归测试；
   - **暂不批量替换现存 ~345 个手写解析辅助函数**，**暂不改造 `scripts/protocol-arkts-bindings.mjs` 输出运行时解码器**。
4. **保数据红线（ADR-0002）**：涉及用户磁盘日志/检查点/库布局的改动，必须证明三态等价并完成旧记录安全排空，严禁盲目 `unlink`。
5. **单域独立切换、严禁一次性大爆炸**：每一步保留主干可编译、可签名安装、可运行 `scripts/test-host.mjs` 与远程 VM 核心旅程。

---

## 三、已拍板决策与拆解后演进顺序（`ADR-A～D` 已定案，详见 `ARCHITECTURE_PROPOSAL.md` 第五章）

- **已拍板建筑决策**：**`ADR-A = 方案 A`**（Core 补普通进度 `operationId` + 有界回执表，彻底淘汰 Host 进度状态机与 `corruptBlocked`；若暂缓升版则仅可按 `ARCHITECTURE_PROPOSAL.md` 5.1 显式切备选 B1 或 B2）；**`ADR-B = 方案 A`**（拆两步升版 `Library48`，上线前须实测旧 v47 Core 遇 v48 库安全拒开）；**`ADR-C = 方案 B`**（暂不合并 WebDAV 同步与库备份，仅迁出 `bookshelfViewMode`）；**`ADR-D = 混合`**（`4A/4B` 纯 UI 层与 `1b/1c` 并行；`4C` 动手前先切出 **9 子端口 `ReadingHostDeps`** 打破与 `app/` 的返工死锁，再等 `1c` 落地及低端机首帧延迟实测）。

| 阶段 | 范围与核心目标（详见 `ARCHITECTURE_PROPOSAL.md` 第五章） | 准入 / 停止条件 |
| :--- | :--- | :--- |
| **P1a：数据安全速效与防回潮** | ① **纯 HarmonyOS 宿主侧**为 [LocalRecoveryGateway.ts](file:///Users/minliny/Developer/Reader/Reader-for-HarmonyOS/entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts) 补齐 `readLibraryBackupIdentityAsync` live-DB 写世代证明；<br>② `sdk/generated/` 入 `entry/vendor/core-harmony/` + SHA-256 指纹校验；<br>③ 合入 Android/iOS dirty WT + `check-baseline-pins.mjs` 纳入 `rebuild-android-*`；<br>④ 棘轮锁死 **630 处 `ctx.controllers.*`** 与 **Core 裸 `conn.transaction` 数**防回潮 | 不改 Core Schema，立即可做，每项独立 PR + 全绿回归 |
| **P1b：Core 行为不变重构** | 将 Core `sqlite_backend/` 剩余 **28 文件 / 83 处**裸 `conn.transaction` 收归 Rust `LayoutWriteTx<'a>` / 显式发布守卫 | 仅 1 次三端重 pin，外部协议零变更 |
| **P1c：唯一一次 Schema 升版** | **Step 1**：升版 `Library48`（新增进度回执表 + R69 租约索引列）并完成旧 v47 Core 遇 v48 安全拒开降级验证；<br>**Step 2**：修复触发器与未封存本地章投影语义 | 仅 1 次三端重 pin；依赖 P1b 收口 |
| **P2：阅读域五组件架构落地** | 保留 A 类底座（~2.01 万）与 Wave 2 B 类 8 域（3.05 万）不重写；**4A/4B 可与 P1b/P1c 并行**；**4C** 先建 9 子端口 `ReadingHostDeps`（约数百行），再落地五组件单向架构（完成后全仓约 **11.5 万行**） | **4A/4B**：清单 `02` 对应子域签认；<br>**4C**：`ReadingHostDeps` 就绪 + 强依赖 **P1c** 落地 + 双端 M3/M4 对等闭环 + 清单 `02` 签认 + 低端机首帧延迟实测 |
| **P3：低风险外围降噪与行为变更尾项** | ① `AppScope` 拆解 `ReaderRuntimeOwner`、合并 `Preferences`、移除 `app/services/` 与 `app/composition/` 传话筒（叠加 P2 后全仓方可落至 **9 万行以内**）；**QA 布局审计引擎须待 4B 真机/VM 签认后再迁出**；<br>② 仅迁出 `WebDavConfiguration.ts` 中 `bookshelfViewMode`；实测 `HttpExecuteHost` 6 类 `rcp` 绕过场景均达标后再收口网络单栈 | 对照清单 `02` 确认非真机适配行为；网络单栈须真机证据 |

---

## 四、相关工作区上位文档

- [subtractive-convergence-plan-20261204.md](file:///Users/minliny/Developer/Reader/Reader-Core/docs/architecture/subtractive-convergence-plan-20261204.md)
- [full-workspace-convergence-audit-20261204.md](file:///Users/minliny/Developer/Reader/Reader-Core/docs/audits/full-workspace-convergence-audit-20261204.md)
- [ADR-0005 减法架构收敛总纲](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/docs/adr/0005-subtractive-architecture-convergence.md)
- [ADR-0002 保数据与显式存储布局](file:///Users/minliny/Developer/Reader/Reader-Core/governance/workspace/docs/adr/0002-preserve-data-and-explicit-storage-layouts.md)
