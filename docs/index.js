(() => {
  const root = document.documentElement;
  const isZh = root.dataset.defaultLang === "zh" || root.lang.toLowerCase().startsWith("zh");

  // Theme toggle persisted in localStorage['lin-doc-theme']
  const themeBtn = document.getElementById("themeBtn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem("lin-doc-theme", next); } catch {}
    });
  }

  // Mobile nav toggle
  const menuBtn = document.getElementById("menuBtn");
  const mainNav = document.getElementById("mainNav");
  if (menuBtn && mainNav) {
    menuBtn.addEventListener("click", () => {
      const open = mainNav.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", String(open));
    });
  }

  // Copy buttons
  document.querySelectorAll("[data-copy-target]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const el = document.getElementById(btn.dataset.copyTarget);
      if (!el) return;
      const text = el.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = isZh ? "已复制" : "Copied";
        setTimeout(() => { btn.textContent = orig; }, 1400);
      } catch {}
    });
  });

  // Interactive Protocol Framing & Direct-Write Inspector
  const inspector = document.getElementById("protocolInspector");
  if (!inspector) return;

  const state = { proto: "length", mode: "direct", transport: "tcp" };

  const PROTOS = {
    length: {
      hdr: isZh ? "4B 长度头 (BE)" : "4B Len (BE)",
      body: isZh ? "载荷字节 Slice[U8] (零拷贝)" : "Payload Slice[U8] (0-copy)",
      tail: isZh ? "上限: maxFrameBytes" : "Cap: maxFrameBytes",
      bench: "2.9 us · 463.5 MB/s (100 sticky frames)",
      alloc: "0 B/op · 0 allocs/op",
      note: isZh
        ? "DecodeLengthFramesZeroCopy 与 PeekLengthField 在分配前校验 maxFrameBytes，零拷贝切片交付。"
        : "DecodeLengthFramesZeroCopy & PeekLengthField enforce maxFrameBytes before allocation with 0-copy slices.",
      init: "let proto = smart_socket.LengthFieldProtocol(4, false, 65_536)"
    },
    delimiter: {
      hdr: isZh ? "64B Min-SIMD 扫描" : "64B Min-SIMD Scan",
      body: isZh ? "帧体 (ByteTree / ReadBuffer)" : "Frame Body (ByteTree / ReadBuffer)",
      tail: "\\r\\n\\r\\n",
      bench: "198.4 ns · 19.23 GB/s (4 KiB scan)",
      alloc: "0 B/op · 0 allocs/op",
      note: isZh
        ? "core.simd.U8x16 64B Min-SIMD 驱动 ReadBuffer.FindBytes 与 DelimiterProtocol，适配 HTTP/RESP/文本协议。"
        : "core.simd.U8x16 64B Min-SIMD drives ReadBuffer.FindBytes & DelimiterProtocol for HTTP, RESP, and text wire protocols.",
      init: 'let proto = smart_socket.DelimiterProtocol("\\r\\n\\r\\n".Bytes().ToList(), 65_536)'
    },
    switchable: {
      hdr: isZh ? "握手协议 (Line)" : "Handshake (Line)",
      body: isZh ? "零丢字节热切换 -> 二进制帧" : "Zero-Loss Switch -> Binary Frames",
      tail: "SwitchableProtocol[T]",
      bench: "0-byte loss on sticky ReadBuffer",
      alloc: "Type-safe · 0 type erasure",
      note: isZh
        ? "QuickServer.WithProtocolFactory 搭配 SwitchableProtocol[T] 直接复用 ReadBuffer 余留字节完成协议升级。"
        : "QuickServer.WithProtocolFactory + SwitchableProtocol[T] upgrades protocols in-place without losing buffered sticky bytes.",
      init: "let server = smart_socket.QuickServer[Frame].New(proto, proc).WithProtocolFactory(() => makeSwitchable())"
    },
    udp: {
      hdr: isZh ? "Fnv1a64 分片路由" : "Fnv1a64 Shard",
      body: isZh ? "无常驻协程 UdpSession 虚拟会话" : "0-Goroutine UdpSession Virtual Peer",
      tail: isZh ? "Fail-Closed + TTL 驱逐" : "Fail-Closed + TTL",
      bench: "22.0 us · 2.9 MB/s (64B UDP loopback)",
      alloc: "0 idle coroutines / peer",
      note: isZh
        ? "UdpServer[T] 将远端 SocketAddr 映射为有序分片虚拟会话，按 Fnv1a64(remoteAddr) % workerCount 严格保序。"
        : "UdpServer[T] maps remote SocketAddr peers to ordered Fnv1a64 shards with Fail-Closed hard caps and TTL eviction.",
      init: "var srv = smart_socket.UdpServer[List[U8]].New(proto, proc, smart_socket.UdpOptions{})"
    }
  };

  const MODES = {
    direct: {
      concurrency: isZh ? "单协程 directWrite (outBuf 合并)" : "1-fiber directWrite (coalesced outBuf)",
      rps: isZh ? "1.92M–2.14M RPS (c=64, p=16, 3.11x)" : "1.92M–2.14M RPS (c=64, p=16, 3.11x)",
      opt: ".WithDirectWrite(true)"
    },
    async: {
      concurrency: isZh ? "明文 TCP 双协程全双工 (WriteBatch)" : "Plain TCP 2-fiber full-duplex (WriteBatch)",
      rps: isZh ? "367.5 MB/s WriteBatch · 618.9 MB/s 广播" : "367.5 MB/s WriteBatch · 618.9 MB/s Broadcast",
      opt: ".WithMonitor(monitor)"
    }
  };

  const TRANSPORTS = {
    tcp: {
      label: isZh ? "明文 TCP (kqueue/epoll/IOCP)" : "Plain TCP (kqueue/epoll/IOCP)",
      loop: isZh ? "支持 directWrite 与全双工双协程" : "Supports directWrite & full-duplex 2-fiber",
      extra: ""
    },
    tls: {
      label: isZh ? "内置 TLS 1.3 (std.tls)" : "Built-in TLS 1.3 (std.tls)",
      loop: isZh ? "单拥有者受保护 I/O 循环 (--race 干净)" : "Single-owner protected I/O loop (--race clean)",
      extra: "\n\t// Use QuickServer TLS listener or WithTransportAdapter for mTLS/TLCP"
    },
    custom: {
      label: isZh ? "CustomTransport (mTLS / TLCP)" : "CustomTransport (mTLS / TLCP)",
      loop: isZh ? "零依赖注入外部加密流适配器" : "Zero-dependency pluggable encrypted stream adapter",
      extra: "\n\tserver = server.WithTransportAdapter(customAdapter)"
    }
  };

  const render = () => {
    const p = PROTOS[state.proto];
    const m = MODES[state.mode];
    const t = TRANSPORTS[state.transport];
    document.getElementById("wireHdr").textContent = p.hdr;
    document.getElementById("wireBody").textContent = p.body;
    document.getElementById("wireTail").textContent = p.tail;
    document.getElementById("statBench").textContent = p.bench;
    document.getElementById("statAlloc").textContent = p.alloc;
    document.getElementById("statMode").textContent = state.proto === "udp" ? t.label : m.rps;
    document.getElementById("statTransport").textContent = state.proto === "udp" ? "UdpServer[T]" : t.loop;
    document.getElementById("inspectorNote").textContent = p.note;

    const code = state.proto === "udp"
      ? `import smart_socket\n\n// Sharded ordered UDP virtual sessions (0 idle coroutines/peer)\n${p.init}\n_ = srv.Listen("127.0.0.1", 9000u16)\n_ = srv.Serve()`
      : `import smart_socket\n\n// ${m.concurrency} · ${t.label}\n${p.init}\nlet monitor = smart_socket.MonitorPlugin[List[U8]].New()\nvar server = smart_socket.QuickServer[List[U8]].New(proto, processor)\n\t${m.opt}${t.extra}\n_ = server.Listen("127.0.0.1", 8080u16)\n_ = server.Serve()`;
    document.getElementById("inspectorCode").textContent = code;
  };

  inspector.querySelectorAll("[data-group]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const grp = btn.dataset.group;
      const val = btn.dataset.val;
      state[grp] = val;
      inspector.querySelectorAll(`[data-group="${grp}"]`).forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      render();
    });
  });

  render();
})();
