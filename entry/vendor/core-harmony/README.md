# @reader/core-harmony

Rust Reader Core 的 HarmonyOS NAPI/ArkTS 包。源码入口为 `native/reader_napi.cpp`、`Index.ets`
和 `sdk/`；`scripts/build-harmony-napi.sh` 默认构建原生库并生成可复制包，测试状态记为 `NOT_RUN`。
仅预先说明必要性后，分别用 `--host-probe` 和 `--sdk-smoke` 显式运行真实宿主 NAPI 探针和 Bun SDK 测试；
两个选项互不自动包含。源码快照、build identity、Native 与 package manifest 的校验继续保留。

此包通过不代表 HarmonyOS App 通过。消费端仍须验证包内 Core identity、NAPI SHA-256 和最终
HAP SHA-256 是同一构建链。

## Host 异步接口

- `http.execute` handler 可返回 `ReaderCoreHttpBytesResponse`。`metadata` 携带状态、响应头、
  最终 URL 和可选字符集，`bodyBytes` 携带原始 `ArrayBuffer` 或 `Uint8Array` 视图。
  SDK 只序列化元信息，Core 在后台解码正文。手动读取 Host 事件的调用方也可等待
  `runtime.completeHostRequestBytes(event, metadata, bodyBytes)`。既有 JSON handler 和
  `completeHostRequest` 继续使用原接口。
- `runtime.assetBridge()` 的 `begin`、`write`、`commit`、`read`（如可用）和 `release` 返回
  Promise。调用方按顺序等待写入与提交，并在清理路径处理释放失败。
- 首帧读取使用 `runtime.readPreparedEntryAsync(params)`。同步 `readPreparedEntry(params)`
  保留给旧调用方。旧 Native 缺少异步入口时，异步接口返回 `storageUnsupported`。
- `runtime.trimMemory(targetBytes)` 同步调整进程内共享读取投影的缓存预算。传入 `0`
  暂停保留投影，省略参数恢复默认值。该方法不产生事件。
- `runtime.request(method, params, { onUpdate })` 在终态前接收增量事件。
  `source.supply` 的 `applyBatch` 在源变更提交后发送 `sourceChanged`。
  文本预取可以传入 `progressEvents: true`，按提交批次收到 `downloadProgress`，
  并在首次提交正文后收到一条标识该书的 `bookChanged`。
  SDK 按现有显式 ACK 模式签收增量事件。
- `runtime.close()` 立即关闭调用入口，Native 在后台释放运行时。
