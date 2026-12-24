# smart-socket

纯 Lin 极简高性能 TCP/TLS 长连接引擎，基于 Lin 原生 M:N 协程与内核轮询器（`kqueue`/`epoll`/`IOCP`）构建，致敬三刀 `smart-socket` 的「极简双核 + 可插拔插件」设计理念。

- **100% 纯 Lin**：零 FFI、零 `unsafe`、零外部依赖。
- **业务零感知粘包/拆包**：采用闭包结构体 `Protocol[T]`（无泛型 `trait` + `dyn` 装箱开销），内置 `LengthFieldProtocol`、`DelimiterProtocol`、`FixedLengthProtocol` 与 `LineProtocol`。
- **复用缓冲 + 自动聚合批量写**：有界 `ReadBuffer`（可复用交换压缩，`0 B/op` / `0 allocs/op`）与 `WriteBuffer`（自动合并连续小包，支持 `Block` / `DropNewest` / `CloseSession` 三种背压策略）。
- **双模并发（`--race` 干净）**：明文 TCP 为真读写双协程全双工；TLS 1.3（`std.tls`）走单拥有者受保护 I/O 循环。
- **服务端级单协程空闲扫描**：启用 `readIdleMs` / `writeIdleMs` 时仅启动 1 个共享扫描协程读取无锁原子时间戳。
- **轻量插件链与分组广播**：内置 `HeartPlugin`、零锁 `MonitorPlugin`（`0 B/op` 快照）、`RateLimiterPlugin`（IP 黑白名单 + 令牌桶限流）及 `SessionHub` 一次编码多端扇出。

## 安装

在 `lin.toml` 中添加依赖：

```toml
[dependencies]
smart_socket = { pkg = "lin-community/smart-socket", version = ">=0.1.0" }
```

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
				.Ok(_) => { _ = s.Write(out.AsSlice()) }
				.Err(_) => { s.Close(true) }
			}
		}
		onStateEvent: (_s, _ev) => {}
	}

	var server = smart_socket.QuickServer[List[U8]].New(proto, processor)
		.WithMonitor(monitor)
	_ = server.Listen("127.0.0.1", 8080u16)
	_ = server.Start()
}
```

完整示例见 [`examples/echo_server.lin`](examples/echo_server.lin) 与 [`examples/length_client.lin`](examples/length_client.lin)。

## 核心 API

- **错误与配置**：`SocketErrorKind`、`SocketError`、`BackpressurePolicy`、`ServerOptions`
- **缓冲**：`ReadBuffer`、`WriteBuffer`、`WriteItem`
- **协议**：`Protocol[T]`、`LengthFieldProtocol(headerBytes, includeHeaderLen, maxFrameBytes)`、`DelimiterProtocol(delim, maxFrameBytes)`、`FixedLengthProtocol(frameLen)`、`LineProtocol(maxLineBytes)`、`IsValidUtf8Bytes`
- **会话**：`StateEvent`、`MessageProcessor[T]`、`Session`（`Id`、`RemoteAddr`、`IsTls`、`IsClosed`、`Write`、`WriteFlush`、`PauseRead`、`ResumeRead`、`SetAttachment`、`Attachment`、`Close(immediate)`）
- **插件**：`Plugin[T]`、`HeartPlugin[T]`、`MonitorPlugin[T]`、`MonitorSnapshot`、`RateLimiterPlugin[T]`、`ExtractRemoteIp`
- **启动器与广播**：`QuickServer[T]`、`QuickClient[T]`、`SessionHub`

## 性能基线（Performance Baselines）

在 `lin 0.21.0`（`aarch64-macos`）下执行 `lin bench . --samples 5 --time 200ms` 实测结果：

| Benchmark | 中位数 (Median) | 波动 (+/-) | 吞吐 (Throughput) | B/op | allocs/op |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `BenchLengthFieldDecode1K`（100 帧粘包） | 108.6 us | 3.0% | 12.3 MB/s | 6.2 KB | 200 |
| `BenchReadBufferCompact` | 140.1 ns | 5.1% | 6.81 GB/s | 0 B | 0 |
| `BenchMonitorSnapshot` | 21.5 ns | 3.6% | - | 0 B | 0 |
| `BenchEchoRoundTrip` | *（需回环 TCP，请在沙箱外实跑）* | - | - | - | - |

## 已知限制（Known Limitations）

- 因 `std.tls.TlsStream` 的 `Read` / `Write` 均需 `var self`，TLS 1.3 会话采用单拥有者受保护 I/O 循环（Unix `20 ms` / Windows `50 ms` 轮询读超时）；明文 TCP 会话为真读写双协程全双工。
- `LengthFieldProtocol`、`DelimiterProtocol`、`LineProtocol` 均在分配载荷缓冲前校验硬上限，`headerBytes` 仅支持 `2` 或 `4`。
- Lin `0.21.0` 暂不支持函数默认参数，因此协议工厂与 `RateLimiterPlugin.New` 需显式传入参数。
- 内置 `std.tls` 服务端面向 TLS 1.3 单证书部署场景。

## 许可证

[Apache-2.0](LICENSE)
