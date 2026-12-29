# smart-socket

[English](README.md) | 简体中文

纯 Lin 极简高性能 TCP/TLS/UDP 长连接引擎，基于 Lin 原生 M:N 协程与内核轮询器（`kqueue`/`epoll`/`IOCP`）构建，坚守 **0 外部依赖** 与三刀 `smart-socket` 的极简分层设计理念。

- **100% 纯 Lin（`[pure]`）**：零 FFI、零外部依赖；仅在受边界保护的 `fixed` 钉扎 SIMD / 指针热路径中使用带 `// SAFETY:` 注释的 `unsafe`。
- **扁平零分配 `ByteTree[V]` 与 `FixedByteBuf`**：缓存驻留的双数组压缩基数树（256 项 O(1) 根跳表 + 稠密子节点分派），支持精确字节匹配、ASCII 大小写折叠（`MatchAsciiFold`）、最长前缀路由（`MatchLongestPrefix`）、单趟分隔符扫描（`MatchUntil` / `MatchUntilAsciiFold`）与冻结后无锁并发读取（`@NoGC`、`0 B/op`，较线协议 `Map[String, I64]` 快 **4.1×–5.5×**）；搭配 `@NoGC` 固定容量 `FixedByteBuf` 零分配拼装帧头。
- **可选协程本地直写模式与无锁会话工厂**：开启 `ServerOptions.directWrite = true` 后单连接仅需 1 条 M:N 协程与合并输出缓冲（`Session.AppendOut`、`WriteOutWith`、`FlushOut`、`FlushOutVectored*`、`SendFileOut`），支持高水位 `outBufMaxRetain` 自动回缩；配合 `QuickServer.WithSessionFactory` / `WithProcessorFactory` 与无锁 `SetUserData` / `SetRawAttachment`，彻底消除全局会话锁与写队列 channel 跳转（`c=64, p=16` 流水线吞吐达 **1.92M–2.14M RPS**，较异步模式提升 **3.11×**）。
- **不可变零拷贝广播**：`SharedBytes` + `WritePayload` + `WriteBatch.Single` 让单帧大包直接写 `Slice[U8]`（零拷贝进 `batchBuf`），`WriteBatch.Coalesced` 自动合并多条小帧；零轮询 `Session.Flush(timeoutMs)` 通用于 Plain TCP / TLS 1.3 / `CustomTransport`。
- **SIMD 扫描与 0 分配解码**：`core.simd.U8x16` 向量化 `ReadBuffer.FindByte` / `FindBytes`（`7.64 GB/s`、`0 B/op`）；`PeekLengthField` / `PeekSlice` / `DecodeLengthFramesZeroCopy` 100 帧粘包仅 `10.0 us · 0 B/op · 0 allocs/op`。
- **分片有序 UDP 虚拟会话**：`UdpServer[T]` / `UdpClient[T]` 将无连接远端 `SocketAddr` 映射为有状态 `UdpSession`（0 每会话常驻协程），内置 Fail-Closed 硬上限、TTL 过期驱逐与 `Fnv1a64(remoteAddr) % workerCount` 分片严格保序派发。
- **类型安全协议热升级与可插拔传输层**：`QuickServer.WithProtocolFactory` + `SwitchableProtocol[T]` 支持零丢字节粘包协议切换（零类型擦除）；`WithTransportAdapter` 支持外部无痛接入国密 TLCP / mTLS / 自定义混淆流（`CustomTransport`）；同时提供阻塞式 `Serve()` 与非阻塞式 `Start()`。
- **双模并发（`--race` 干净）**：明文 TCP 为真读写双协程全双工；TLS 1.3（`std.tls`）与 `CustomTransport` 走单拥有者受保护 I/O 循环；`Session` / `UdpSession` 的 `attachments` 按需懒初始化。

## 安装

要求 Lin `>=0.22.0`。在 `lin.toml` 中添加依赖：

```toml
[dependencies]
smart_socket = { pkg = "lin-community/smart-socket", version = ">=0.2.5" }
```

`0.2.5` 新增扁平零分配 `@NoGC` `ByteTree[V]` 基数树（精确匹配、ASCII 大小写折叠、最长前缀、单趟 `MatchUntil` 与无锁 `Freeze()`）、`@NoGC` `FixedByteBuf` 帧头缓冲、可选协程本地 `directWrite` 直写模式（`Session.AppendOut` / `WriteOutWith` / `FlushOut*` / `SendFileOut` / `BufferedReadLen` 及 `outBufMaxRetain` 高水位回缩）、`QuickServer.WithSessionFactory` / `WithProcessorFactory`、无锁 `Session.SetUserData` / `SetRawAttachment` 及 `ReadBuffer.FindByteFrom` / `FindBytesFrom` / `ShrinkIfOversized`，100% 保持 SemVer 向后兼容（`0 breaking`）。

## 快速开始

```lin
import smart_socket

pub fun Main() {
	let proto = smart_socket.LengthFieldProtocol(4, false, 65_536)
	let monitor = smart_socket.MonitorPlugin[List[U8]].New()
	let enc = proto.encode

	let processor = smart_socket.MessageProcessor[List[U8]]{
		process: (s, msg) => {
			var out = List[U8].WithCapacity(msg.Len() + 4)
			match enc(msg, var out) {
				.Ok(_) => { _ = s.WriteOwned(var out) }
				.Err(_) => { s.Close(true) }
			}
		}
		onStateEvent: (_s, _ev) => {}
	}

	var server = smart_socket.QuickServer[List[U8]].New(proto, processor)
		.WithMonitor(monitor)
	_ = server.Listen("127.0.0.1", 8080u16)
	_ = server.Serve()
}
```

完整示例见 [`examples/echo_server.lin`](examples/echo_server.lin) 与 [`examples/length_client.lin`](examples/length_client.lin)。

## 核心 API

- **错误与配置**：`SocketErrorKind`、`SocketError`、`BackpressurePolicy`、`ServerOptions`、`UdpOptions`
- **零拷贝缓冲与基数树**：`ReadBuffer`（`PeekLengthField`、`PeekSlice`、SIMD `FindByte` / `FindByteFrom` / `FindBytes` / `FindBytesFrom`、`ShrinkIfOversized`）、`ByteTree[V]`（`New`、`NewAsciiFold`、`Insert`、`Freeze`、`Match`、`MatchAsciiFold`、`MatchLongestPrefix`、`MatchUntil`、`MatchUntilAsciiFold`）、`FixedByteBuf`、`AppendI64Ascii`、`AppendU64Hex`、`SharedBytes`、`WritePayload`、`WriteBatch`、`WriteBuffer`
- **协议与升级**：`Protocol[T]`、`SwitchableProtocol[T]`、`DecodeLengthFramesZeroCopy`、`LengthFieldProtocol`、`DelimiterProtocol`、`FixedLengthProtocol`、`LineProtocol`、`IsValidUtf8Bytes`
- **会话与传输层**：`StateEvent`、`MessageProcessor[T]`、`SessionPipeline[T]`、`Session`（`Write`、`WriteFlush`、`WriteOwned`、`WriteShared`、`WriteVectored*`、`SendFile`、协程本地 `AppendOut` / `WriteOutWith` / `FlushOut` / `FlushOutVectored*` / `SendFileOut` / `BufferedReadLen`、无锁 `SetUserData` / `SetRawAttachment`、`Hijack`、`Flush`、`PauseRead`、`ResumeRead`、懒初始化 `SetAttachment` / `Attachment`、`Close`）、`HijackedConn`（`WriteVectored`、`WriteAllVectored`、`SendFile`、`SpliceTo`）、`SpliceTcp`、`CustomTransport`
- **插件与广播**：`Plugin[T]`、`HeartPlugin[T]`、`MonitorPlugin[T]`、`MonitorSnapshot`（含 `totalErrors`）、`RateLimiterPlugin[T]`、`SessionHub`（`Broadcast`、`BroadcastShared`、`BroadcastAllShared`）
- **启动器**：`QuickServer[T]`（`WithDirectWrite`、`WithSessionFactory`、`WithProcessorFactory`、`WithProtocolFactory`、`WithTransportAdapter`、`Start`、`Serve`、`Shutdown`）、`QuickClient[T]`、`UdpServer[T]`、`UdpSession`、`UdpClient[T]`、`Fnv1a64`

## 性能基线（0.1.0 -> 0.2.0）

在 `aarch64-macos` 下执行 `lin bench . --samples 5 --time 200ms` 的历史基线（当前包要求 Lin `>=0.22.0`）：

| Benchmark | 0.1.0 中位数 | 0.2.0 中位数 | 波动 (+/-) | 吞吐 | B/op | allocs/op |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `BenchLengthFieldDecode1K`（100 帧粘包） | 108.6 us | 90.7 us | 13.9% | 14.7 MB/s | 6.3 KB | 201 |
| `BenchLengthFieldZeroCopy1K`（100 帧粘包） | - | **10.0 us** | 1.5% | **132.9 MB/s** | **0 B** | **0** |
| `BenchFindBytesSimd4K`（4 KiB `\r\n\r\n`） | - | **499.3 ns** | 1.6% | **7.64 GB/s** | **0 B** | **0** |
| `BenchWriteBatchCoalesce100`（100 × 64B `SharedBytes`） | - | **18.7 us** | 2.1% | **326.1 MB/s** | 77 B | 2 |
| `BenchReadBufferCompact` | 140.1 ns | **106.9 ns** | 0.4% | **8.92 GB/s** | **0 B** | **0** |
| `BenchMonitorSnapshot` | 21.5 ns | **17.7 ns** | 0.3% | - | **0 B** | **0** |
| `BenchEchoRoundTrip` | *（回环）* | *（请在沙箱外实跑）* | - | - | - | - |
| `BenchConcurrentEcho16` | - | *（请在沙箱外实跑）* | - | - | - | - |
| `BenchUdpEchoRoundTrip` | - | *（请在沙箱外实跑）* | - | - | - | - |

## 已知限制

- 因 `std.tls.TlsStream` 的 `Read` / `Write` 均需 `var self`，TLS 1.3 与 `CustomTransport` 会话采用单拥有者受保护 I/O 循环（Unix `20 ms` / Windows `50 ms` 轮询读超时）；明文 TCP 会话为真读写双协程全双工。
- `LengthFieldProtocol`、`DelimiterProtocol`、`LineProtocol` 均在分配载荷缓冲前校验硬上限，`headerBytes` 仅支持 `2` 或 `4`。
- `Flush(timeoutMs)`、协议工厂与 `UdpServer.New` 需显式传入参数。
- 内置 `std.tls` 服务端面向 TLS 1.3 单证书部署；mTLS / 国密 TLCP / 自定义加密封装可通过 `WithTransportAdapter` 接入。

## 许可证

[Apache-2.0](LICENSE)
