# smart-socket

Pure-Lin minimalist high-performance TCP/TLS long-connection engine built on Lin's M:N coroutines and netpoller (`kqueue`/`epoll`/`IOCP`), inspired by Java's `smart-socket`.

- **100% pure Lin**: zero FFI, zero `unsafe`, zero external dependencies.
- **Zero-pain framing**: closure-struct `Protocol[T]` (no generic trait + `dyn` boxing) with built-in `LengthFieldProtocol`, `DelimiterProtocol`, `FixedLengthProtocol`, and `LineProtocol`.
- **Reusable buffers & batch coalescing**: bounded `ReadBuffer` with reusable-swap compaction (`0 B/op`, `0 allocs/op`) and `WriteBuffer` with automatic batch coalescing + `BackpressurePolicy` (`Block` / `DropNewest` / `CloseSession`).
- **Dual-mode concurrency (`--race` clean)**: full-duplex reader/writer coroutines for plain TCP; single-owner protected I/O loop for TLS 1.3 (`std.tls`).
- **Server-wide idle scanner**: single shared coroutine checks atomic `lastReadMs` / `lastWriteMs` when `readIdleMs > 0` or `writeIdleMs > 0`.
- **Composable plugins & broadcast hub**: `HeartPlugin`, lock-free `MonitorPlugin` (`0 B/op` snapshot), `RateLimiterPlugin` (IP blacklist/whitelist + token bucket), and `SessionHub` encode-once fan-out broadcasting.

## Installation

Add `smart-socket` to `lin.toml`:

```toml
[dependencies]
smart_socket = { pkg = "lin-community/smart-socket", version = ">=0.1.0" }
```

## Quick Start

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

See [`examples/echo_server.lin`](examples/echo_server.lin) and [`examples/length_client.lin`](examples/length_client.lin) for runnable examples.

## Core APIs

- **Errors & options**: `SocketErrorKind`, `SocketError`, `BackpressurePolicy`, `ServerOptions`
- **Buffers**: `ReadBuffer`, `WriteBuffer`, `WriteItem`
- **Protocols**: `Protocol[T]`, `LengthFieldProtocol(headerBytes, includeHeaderLen, maxFrameBytes)`, `DelimiterProtocol(delim, maxFrameBytes)`, `FixedLengthProtocol(frameLen)`, `LineProtocol(maxLineBytes)`, `IsValidUtf8Bytes`
- **Sessions**: `StateEvent`, `MessageProcessor[T]`, `Session` (`Id`, `RemoteAddr`, `IsTls`, `IsClosed`, `Write`, `WriteFlush`, `PauseRead`, `ResumeRead`, `SetAttachment`, `Attachment`, `Close(immediate)`)
- **Plugins**: `Plugin[T]`, `HeartPlugin[T]`, `MonitorPlugin[T]`, `MonitorSnapshot`, `RateLimiterPlugin[T]`, `ExtractRemoteIp`
- **Endpoints & broadcast**: `QuickServer[T]`, `QuickClient[T]`, `SessionHub`

## Performance Baselines

Measured with `lin bench . --samples 5 --time 200ms` on `lin 0.21.0` (`aarch64-macos`):

| Benchmark | Median | +/- | Throughput | B/op | allocs/op |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `BenchLengthFieldDecode1K` (100 sticky frames) | 108.6 us | 3.0% | 12.3 MB/s | 6.2 KB | 200 |
| `BenchReadBufferCompact` | 140.1 ns | 5.1% | 6.81 GB/s | 0 B | 0 |
| `BenchMonitorSnapshot` | 21.5 ns | 3.6% | - | 0 B | 0 |
| `BenchEchoRoundTrip` | *(loopback TCP — run outside sandbox)* | - | - | - | - |

## Known Limitations

- TLS 1.3 sessions (`std.tls.TlsStream`) use a single-owner I/O loop with a short poll read timeout (`20 ms` Unix / `50 ms` Windows) because `Read` and `Write` both borrow `var self`. Plain TCP sessions run true full-duplex reader/writer coroutines.
- `LengthFieldProtocol`, `DelimiterProtocol`, and `LineProtocol` enforce `maxFrameBytes` / `maxLineBytes` before allocating payload buffers; `headerBytes` must be `2` or `4`.
- `Protocol[T]` factories take explicit parameters (Lin `0.21.0` does not support default function arguments).
- Built-in `std.tls` server support targets TLS 1.3 single-certificate deployments.

## License

[Apache-2.0](LICENSE)
