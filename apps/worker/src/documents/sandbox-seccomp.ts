// Linux UAPI: audit.h, seccomp.h, filter.h and the native syscall tables.
const native = {
  x64: {
    audit: 0xc000003e,
    socket: 41,
    socketpair: 53,
    mmap: 9,
    fcntl: 72,
    keys: [248, 249, 250],
    ipcAllocation: [29, 64, 68, 240, 319],
    kernelBuffers: [278, 298, 321, 323],
    processAccess: [101, 311],
  },
  arm64: {
    audit: 0xc00000b7,
    socket: 198,
    socketpair: 199,
    mmap: 222,
    fcntl: 25,
    keys: [217, 218, 219],
    ipcAllocation: [194, 190, 186, 180, 279],
    kernelBuffers: [75, 241, 280, 282],
    processAccess: [117, 271],
  },
};

export function sandboxFilter(arch: string): Buffer {
  if (arch !== "x64" && arch !== "arm64")
    throw new Error("Unsupported sandbox architecture");

  const {
    audit,
    socket,
    socketpair,
    mmap,
    fcntl,
    keys,
    ipcAllocation,
    kernelBuffers,
    processAccess,
  } = native[arch];
  const load = 0x20; // BPF_LD | BPF_W | BPF_ABS
  const equal = 0x15; // BPF_JMP | BPF_JEQ | BPF_K
  const atLeast = 0x35; // BPF_JMP | BPF_JGE | BPF_K
  const bitSet = 0x45; // BPF_JMP | BPF_JSET | BPF_K
  const and = 0x54; // BPF_ALU | BPF_AND | BPF_K
  const ret = 0x06; // BPF_RET | BPF_K
  const kill = 0x80000000; // SECCOMP_RET_KILL_PROCESS
  const deny = 0x00050001; // SECCOMP_RET_ERRNO | EPERM
  const allow = 0x7fff0000; // SECCOMP_RET_ALLOW
  const instructions = [
    [load, 0, 0, 4], // seccomp_data.arch
    [equal, 1, 0, audit],
    [ret, 0, 0, kill],
    [load, 0, 0, 0], // seccomp_data.nr
    ...(arch === "x64"
      ? [
          [bitSet, 0, 1, 0x40000000], // Reject the x32 ABI on x86-64.
          [ret, 0, 0, kill],
          [atLeast, 0, 2, 512], // Older kernels also accepted x32 syscalls without the ABI bit.
          [atLeast, 1, 0, 548],
          [ret, 0, 0, kill],
        ]
      : []),
    // Block io_uring, memfds, keyrings, IPC creation and other retained kernel buffers.
    // Block ptrace and process_vm_writev to protect the trusted namespace reaper.
    ...[
      425,
      426,
      427,
      447,
      ...keys,
      ...ipcAllocation,
      ...kernelBuffers,
      ...processAccess,
    ].flatMap((number) => [
      [equal, 0, 1, number],
      [ret, 0, 0, deny],
    ]),
    [equal, 0, 4, mmap],
    [load, 0, 0, 40], // Low word of seccomp_data.args[3] (mmap flags).
    [and, 0, 0, 0x21], // MAP_ANONYMOUS | MAP_SHARED
    [equal, 0, 1, 0x21],
    [ret, 0, 0, deny],
    [load, 0, 0, 0],
    [equal, 0, 3, fcntl],
    [load, 0, 0, 24], // Low word of seccomp_data.args[1] (fcntl command).
    [equal, 0, 1, 1031], // F_SETPIPE_SZ
    [ret, 0, 0, deny],
    [load, 0, 0, 0],
    [equal, 2, 0, socket],
    [equal, 1, 0, socketpair],
    [ret, 0, 0, allow],
    [load, 0, 0, 16], // Low word of seccomp_data.args[0] (socket domain).
    [equal, 1, 0, 1], // AF_UNIX remains available inside the isolated mount and network namespaces.
    [ret, 0, 0, deny],
    [ret, 0, 0, allow],
  ];

  const filter = Buffer.alloc(instructions.length * 8);
  instructions.forEach(([code, jumpTrue, jumpFalse, value], index) => {
    const offset = index * 8;
    filter.writeUInt16LE(code, offset);
    filter.writeUInt8(jumpTrue, offset + 2);
    filter.writeUInt8(jumpFalse, offset + 3);
    filter.writeUInt32LE(value, offset + 4);
  });
  return filter;
}
