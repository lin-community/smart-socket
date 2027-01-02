# smart-socket

English | [简体中文](README.zh-CN.md)

Pure-Lin minimalist high-performance TCP/TLS/UDP long-connection engine built on Lin's M:N coroutines and netpoller (`kqueue`/`epoll`/`IOCP`), inspired by Java's `smart-socket`.

- **100% pure Lin (`[pure]`)**: zero FFI, zero external dependencies; the only `unsafe` lines are bounded `fixed`-pinned SIMD/pointer hot loops annotated with `// SAFETY:`.
- **Flat zero-alloc `ByteTree[V]` & `FixedByteBuf`**: cache-resident 2-array compressed radix trie with O(1) 256-entry root jump table, dense child slices, ASCII case-folding (`MatchAsciiFold`), longest-prefix match (`MatchLongestPrefix`), single-pass delimiter scanning (`MatchUntil` / `MatchUntilAsciiFold`), and lock-free frozen concurrent reads (`@NoGC`, `0 B/op`, **4.1×–5.5×** faster than wire `Map[String, I64]` lookups). Paired with `@NoGC` `FixedByteBuf` (`WriteU16Be`/`WriteU32Be`/`WriteU64Be`/`WriteI64Ascii`/`WriteU64Hex`).
- **Opt-in fiber-local direct-write mode & zero-lock session factories**: `ServerOptions.directWrite = true` runs a single M:N fiber per connection with a coalesced `outBuf` (`Session.AppendOut`, `WriteOutWith`, `FlushOut`, `FlushOutVectored*`, `SendFileOut`), automatic high-water `outBufMaxRetain` shrinking, and `QuickServer.WithSessionFactory` / `WithProcessorFactory` + lock-free `SetUserData` / `SetRawAttachment` — pushing **1.92M–2.14M RPS** (`3.11×` faster on `c=64, p=16` pipelined bursts) with zero global map locks and zero write-queue channel hops.
- **Immutable zero-copy broadcasting**: `SharedBytes` + `WritePayload` + `WriteBatch.Single` writes single large frames directly from `Slice[U8]` (no copy into `batchBuf`), while `WriteBatch.Coalesced` merges small frames. Zero-polling `Session.Flush(timeoutMs)` works identically across Plain TCP, TLS 1.3, and `CustomTransport`.
- **SIMD scanning & 0-alloc decoding**: `core.simd.U8x16` 64B Min-SIMD `ReadBuffer.FindByte` / `FindBytes` (`19.23 GB/s`, `0 B/op`), plus `PeekLengthField` / `PeekSlice` / `DecodeLengthFramesZeroCopy` (`2.9 us`, `463.5 MB/s`, `0 B/op`, `0 allocs/op` for 100 sticky frames).
- **Sharded ordered UDP virtual sessions**: `UdpServer[T]` / `UdpClient[T]` map remote `SocketAddr` peers onto stateful `UdpSession` handles with zero idle coroutines per peer, Fail-Closed hard caps, TTL eviction, and `Fnv1a64(remoteAddr) % workerCount` ordered shards.
- **Type-safe hot protocol upgrades & pluggable transports**: `QuickServer.WithProtocolFactory` + `SwitchableProtocol[T]` enables zero-loss sticky-packet protocol switching (e.g. text handshake -> binary frames) with zero type erasure; `WithTransportAdapter` plugs in custom encrypted streams (`CustomTransport`) without adding dependencies; blocking `Serve()` complements non-blocking `Start()`.
- **Dual-mode concurrency (`--race` clean)**: full-duplex reader/writer coroutines for plain TCP; single-owner protected I/O loop for TLS 1.3 (`std.tls`) and `CustomTransport`; lazy `attachments` map allocation on `Session` / `UdpSession`.

## Installation

Requires Lin `>=0.22.0`. Add `smart-socket` to `lin.toml`:

```toml
[dependencies]
smart_socket = { pkg = "lin-community/smart-socket", version = ">=0.2.11" }
```

Recent `0.2.9–0.2.11` releases on Lin `0.22.0` add `@Align(64)` + `activeShardMask` sharded `MonitorCounters`, 64B Min-SIMD `ReadBuffer.FindByte`, zero-alloc `WriteBatch` coalescing, `@Cold` error paths, typed `Channel[Unit]` / `WriterOutcome` lifecycle signaling (eliminating `Channel[Bool](1)` pseudo-locks), permanent half-close/oversize/corrupt-frame fault-injection regression tests (`src/s2_fault_injection_test.lin`), and `--opt speed` / `--race` / `--ubsan` CI verification — all 100% SemVer backward-compatible (`0 breaking`). Earlier `0.2.5+` upgrades introduced the flat zero-alloc `@NoGC` `ByteTree[V]` radix trie, `@NoGC` `FixedByteBuf` wire framing buffer, opt-in fiber-local `directWrite` mode (`Session.AppendOut` / `WriteOutWith` / `FlushOut*` / `SendFileOut` / `BufferedReadLen` with high-water `outBufMaxRetain` shrink), `QuickServer.WithSessionFactory` / `WithProcessorFactory`, lock-free `Session.SetUserData` / `SetRawAttachment`, and `ReadBuffer.FindByteFrom` / `FindBytesFrom` / `ShrinkIfOversized`.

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

## Performance Baselines (Lin 0.22.0, `--opt speed`)

Measured with `lin bench --opt speed --time 100ms --samples 3 .` on `aarch64-macos` (`smart-socket@0.2.11`, Lin `0.22.0`, zero non-test runtime changes from `0.2.10`):

| Benchmark | Median | +/- | Throughput | B/op | allocs/op |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `BenchLengthFieldDecode1K` (100 sticky frames) | **24.8 us** | 1.6% | 53.8 MB/s | 6.3 KB | 203 |
| `BenchLengthFieldZeroCopy1K` (100 sticky frames) | **2.9 us** | 0.7% | **463.5 MB/s** | **0 B** | **0** |
| `BenchFindBytesSimd4K` (4 KiB `\r\n\r\n`) | **198.4 ns** | 7.1% | **19.23 GB/s** | **0 B** | **0** |
| `BenchWriteBatchCoalesce100` (100 x 64B `SharedBytes`) | **16.6 us** | 2.2% | **367.5 MB/s** | **0 B** | **0** |
| `BenchReadBufferCompact` | **107.9 ns** | 1.2% | **8.84 GB/s** | **0 B** | **0** |
| `BenchMonitorSnapshot` | **18.6 ns** | 0.3% | - | **0 B** | **0** |
| `BenchEchoRoundTrip` (64B TCP loopback) | **32.9 us** | 5.0% | 2.0 MB/s | 505 B | 9 |
| `BenchConcurrentEcho16` (16 concurrent TCP conns) | **178.0 us** | 1.5% | 5.8 MB/s | 2.5 KB | 52 |
| `BenchUdpEchoRoundTrip` (64B UDP loopback) | **22.0 us** | 1.9% | 2.9 MB/s | 1.4 KB | 24 |
| `BenchHubBroadcastShared500` (500 sessions) | **49.3 us** | 4.1% | **618.9 MB/s** | **0 B** | **0** |
| `BenchByteTreeHeaderFold32` | **96.4 ns** | 1.6% | **138.6 MB/s** | **0 B** | **0** |
| `BenchFixedByteBufHttpHead` | **56.5 ns** | 0.4% | **708.5 MB/s** | **0 B** | **0** |

## Known Limitations

- TLS 1.3 (`std.tls.TlsStream`) and `CustomTransport` sessions run a single-owner I/O loop with a short poll read timeout (`20 ms` Unix / `50 ms` Windows); plain TCP sessions run true full-duplex reader/writer coroutines.
- `LengthFieldProtocol`, `DelimiterProtocol`, and `LineProtocol` enforce `maxFrameBytes` / `maxLineBytes` before allocating payload buffers; `headerBytes` must be `2` or `4`.
- `Flush(timeoutMs)`, `Protocol[T]` factories, and `UdpServer.New` take explicit arguments.
- Built-in `std.tls` server support targets TLS 1.3 single-certificate deployments; plug in mTLS / TLCP / custom framing via `WithTransportAdapter`.

## License

[Apache-2.0](LICENSE)
