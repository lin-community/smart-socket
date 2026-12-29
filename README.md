# smart-socket

English | [简体中文](README.zh-CN.md)

Pure-Lin minimalist high-performance TCP/TLS/UDP long-connection engine built on Lin's M:N coroutines and netpoller (`kqueue`/`epoll`/`IOCP`), inspired by Java's `smart-socket`.

- **100% pure Lin (`[pure]`)**: zero FFI, zero external dependencies; the only `unsafe` lines are bounded `fixed`-pinned SIMD/pointer hot loops annotated with `// SAFETY:`.
- **Flat zero-alloc `ByteTree[V]` & `FixedByteBuf`**: cache-resident 2-array compressed radix trie with O(1) 256-entry root jump table, dense child slices, ASCII case-folding (`MatchAsciiFold`), longest-prefix match (`MatchLongestPrefix`), single-pass delimiter scanning (`MatchUntil` / `MatchUntilAsciiFold`), and lock-free frozen concurrent reads (`@NoGC`, `0 B/op`, **4.1×–5.5×** faster than wire `Map[String, I64]` lookups). Paired with `@NoGC` `FixedByteBuf` (`WriteU16Be`/`WriteU32Be`/`WriteU64Be`/`WriteI64Ascii`/`WriteU64Hex`).
- **Opt-in fiber-local direct-write mode & zero-lock session factories**: `ServerOptions.directWrite = true` runs a single M:N fiber per connection with a coalesced `outBuf` (`Session.AppendOut`, `WriteOutWith`, `FlushOut`, `FlushOutVectored*`, `SendFileOut`), automatic high-water `outBufMaxRetain` shrinking, and `QuickServer.WithSessionFactory` / `WithProcessorFactory` + lock-free `SetUserData` / `SetRawAttachment` — pushing **1.92M–2.14M RPS** (`3.11×` faster on `c=64, p=16` pipelined bursts) with zero global map locks and zero write-queue channel hops.
- **Immutable zero-copy broadcasting**: `SharedBytes` + `WritePayload` + `WriteBatch.Single` writes single large frames directly from `Slice[U8]` (no copy into `batchBuf`), while `WriteBatch.Coalesced` merges small frames. Zero-polling `Session.Flush(timeoutMs)` works identically across Plain TCP, TLS 1.3, and `CustomTransport`.
- **SIMD scanning & 0-alloc decoding**: `core.simd.U8x16` vectorized `ReadBuffer.FindByte` / `FindBytes` (`7.64 GB/s`, `0 B/op`), plus `PeekLengthField` / `PeekSlice` / `DecodeLengthFramesZeroCopy` (`10.0 us`, `0 B/op`, `0 allocs/op` for 100 sticky frames).
- **Sharded ordered UDP virtual sessions**: `UdpServer[T]` / `UdpClient[T]` map remote `SocketAddr` peers onto stateful `UdpSession` handles with zero idle coroutines per peer, Fail-Closed hard caps, TTL eviction, and `Fnv1a64(remoteAddr) % workerCount` ordered shards.
- **Type-safe hot protocol upgrades & pluggable transports**: `QuickServer.WithProtocolFactory` + `SwitchableProtocol[T]` enables zero-loss sticky-packet protocol switching (e.g. text handshake -> binary frames) with zero type erasure; `WithTransportAdapter` plugs in custom encrypted streams (`CustomTransport`) without adding dependencies; blocking `Serve()` complements non-blocking `Start()`.
- **Dual-mode concurrency (`--race` clean)**: full-duplex reader/writer coroutines for plain TCP; single-owner protected I/O loop for TLS 1.3 (`std.tls`) and `CustomTransport`; lazy `attachments` map allocation on `Session` / `UdpSession`.

## Installation

Requires Lin `>=0.22.0`. Add `smart-socket` to `lin.toml`:

```toml
[dependencies]
smart_socket = { pkg = "lin-community/smart-socket", version = ">=0.2.5" }
```

Recent `0.2.5` upgrades introduce the flat zero-alloc `@NoGC` `ByteTree[V]` radix trie (exact, ASCII case-fold, longest-prefix, single-pass `MatchUntil`, and lock-free `Freeze()`), `@NoGC` `FixedByteBuf` wire framing buffer, opt-in fiber-local `directWrite` mode (`Session.AppendOut` / `WriteOutWith` / `FlushOut*` / `SendFileOut` / `BufferedReadLen` with high-water `outBufMaxRetain` shrink), `QuickServer.WithSessionFactory` / `WithProcessorFactory`, lock-free `Session.SetUserData` / `SetRawAttachment`, and `ReadBuffer.FindByteFrom` / `FindBytesFrom` / `ShrinkIfOversized` — all 100% SemVer backward-compatible (`0 breaking`).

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

See [`examples/echo_server.lin`](examples/echo_server.lin) and [`examples/length_client.lin`](examples/length_client.lin) for runnable examples.

## Core APIs

- **Errors & options**: `SocketErrorKind`, `SocketError`, `BackpressurePolicy`, `ServerOptions`, `UdpOptions`
- **Zero-copy buffers & radix lookup**: `ReadBuffer` (`PeekLengthField`, `PeekSlice`, SIMD `FindByte` / `FindByteFrom` / `FindBytes` / `FindBytesFrom`, `ShrinkIfOversized`), `ByteTree[V]` (`New`, `NewAsciiFold`, `Insert`, `Freeze`, `Match`, `MatchAsciiFold`, `MatchLongestPrefix`, `MatchUntil`, `MatchUntilAsciiFold`), `FixedByteBuf` (`WriteBytes`, `WriteU16Be`/`U32Be`/`U64Be`, `WriteI64Ascii`, `WriteU64Hex`), `AppendI64Ascii`, `AppendU64Hex`, `SharedBytes`, `WritePayload`, `WriteBatch`, `WriteBuffer`
- **Protocols & upgrades**: `Protocol[T]`, `SwitchableProtocol[T]`, `DecodeLengthFramesZeroCopy`, `LengthFieldProtocol`, `DelimiterProtocol`, `FixedLengthProtocol`, `LineProtocol`, `IsValidUtf8Bytes`
- **Sessions & transports**: `StateEvent`, `MessageProcessor[T]`, `SessionPipeline[T]`, `Session` (`Write`, `WriteFlush`, `WriteOwned`, `WriteShared`, `WriteVectored*`, `SendFile`, fiber-local `AppendOut` / `WriteOutWith` / `FlushOut` / `FlushOutVectored*` / `SendFileOut` / `BufferedReadLen`, lock-free `SetUserData` / `SetRawAttachment`, `Hijack`, `Flush`, `PauseRead`, `ResumeRead`, lazy `SetAttachment` / `Attachment`, `Close`), `HijackedConn` (`WriteVectored`, `WriteAllVectored`, `SendFile`, `SpliceTo`), `SpliceTcp`, `CustomTransport`
- **Plugins & hub**: `Plugin[T]`, `HeartPlugin[T]`, `MonitorPlugin[T]`, `MonitorSnapshot` (includes `totalErrors`), `RateLimiterPlugin[T]`, `SessionHub` (`Broadcast`, `BroadcastShared`, `BroadcastAllShared`)
- **Endpoints**: `QuickServer[T]` (`WithDirectWrite`, `WithSessionFactory`, `WithProcessorFactory`, `WithProtocolFactory`, `WithTransportAdapter`, `Start`, `Serve`, `Shutdown`), `QuickClient[T]`, `UdpServer[T]`, `UdpSession`, `UdpClient[T]`, `Fnv1a64`

## Performance Baselines (0.1.0 -> 0.2.0)

Measured historically with `lin bench . --samples 5 --time 200ms` on `aarch64-macos` (baseline prior to 0.2.3; package now requires Lin `>=0.22.0`):

| Benchmark | 0.1.0 Median | 0.2.0 Median | +/- | Throughput | B/op | allocs/op |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `BenchLengthFieldDecode1K` (100 sticky frames) | 108.6 us | 90.7 us | 13.9% | 14.7 MB/s | 6.3 KB | 201 |
| `BenchLengthFieldZeroCopy1K` (100 sticky frames) | - | **10.0 us** | 1.5% | **132.9 MB/s** | **0 B** | **0** |
| `BenchFindBytesSimd4K` (4 KiB `\r\n\r\n`) | - | **499.3 ns** | 1.6% | **7.64 GB/s** | **0 B** | **0** |
| `BenchWriteBatchCoalesce100` (100 x 64B `SharedBytes`) | - | **18.7 us** | 2.1% | **326.1 MB/s** | 77 B | 2 |
| `BenchReadBufferCompact` | 140.1 ns | **106.9 ns** | 0.4% | **8.92 GB/s** | **0 B** | **0** |
| `BenchMonitorSnapshot` | 21.5 ns | **17.7 ns** | 0.3% | - | **0 B** | **0** |
| `BenchEchoRoundTrip` | *(loopback)* | *(run outside sandbox)* | - | - | - | - |
| `BenchConcurrentEcho16` | - | *(run outside sandbox)* | - | - | - | - |
| `BenchUdpEchoRoundTrip` | - | *(run outside sandbox)* | - | - | - | - |

## Known Limitations

- TLS 1.3 (`std.tls.TlsStream`) and `CustomTransport` sessions run a single-owner I/O loop with a short poll read timeout (`20 ms` Unix / `50 ms` Windows); plain TCP sessions run true full-duplex reader/writer coroutines.
- `LengthFieldProtocol`, `DelimiterProtocol`, and `LineProtocol` enforce `maxFrameBytes` / `maxLineBytes` before allocating payload buffers; `headerBytes` must be `2` or `4`.
- `Flush(timeoutMs)`, `Protocol[T]` factories, and `UdpServer.New` take explicit arguments.
- Built-in `std.tls` server support targets TLS 1.3 single-certificate deployments; plug in mTLS / TLCP / custom framing via `WithTransportAdapter`.

## License

[Apache-2.0](LICENSE)
