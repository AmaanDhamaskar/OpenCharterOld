import { Duplex } from "node:stream";

const maxBatchBytes = 2_048;
const maxTranscriptBytes = 8_192;

function boundedSize(frames: Buffer[], previousBytes: number): number {
  const size = frames.reduce((total, part) => total + part.length, 0);
  if (size > maxBatchBytes || previousBytes + size > maxTranscriptBytes) {
    throw new Error("Fixture transcript limit exceeded");
  }
  return size;
}

export function int16(value: number): Buffer {
  const bytes = Buffer.alloc(2);
  bytes.writeInt16BE(value);
  return bytes;
}

export function int32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
}

export function cString(value: string): Buffer {
  return Buffer.from(value + "\0", "utf8");
}

export function frame(code: string, ...body: Buffer[]): Buffer {
  const length = body.reduce((size, part) => size + part.length, 4);
  return Buffer.concat([Buffer.from(code, "ascii"), int32(length), ...body]);
}

export function startup(...fields: string[]): Buffer {
  const body = Buffer.concat([
    int32(196608),
    ...fields.map(cString),
    cString(""),
  ]);
  return Buffer.concat([int32(body.length + 4), body]);
}

export function ready(status: "I" | "T" | "E"): Buffer {
  return frame("Z", Buffer.from(status, "ascii"));
}

export function command(tag: string): Buffer {
  return frame("C", cString(tag));
}

export function simpleQuery(sql: string): Buffer {
  return frame("Q", cString(sql));
}

export function projectedText(value: string, name = "frame"): Buffer[] {
  return [
    frame(
      "T",
      int16(1),
      cString(name),
      int32(0),
      int16(0),
      int32(25),
      int16(-1),
      int32(-1),
      int16(0),
    ),
    frame(
      "D",
      int16(1),
      int32(Buffer.byteLength(value, "ascii")),
      Buffer.from(value, "ascii"),
    ),
  ];
}

export function diagnostic(kind: "E" | "N", code: string): Buffer {
  return frame(
    kind,
    cString(kind === "E" ? "SERROR" : "SNOTICE"),
    cString("C" + code),
    cString("Msynthetic message"),
    cString("Dsynthetic detail"),
    cString(""),
  );
}

/** The exact expected frontend bytes are consumed in memory. There is no network fallback. */
export class PgFixture extends Duplex {
  #remaining = Buffer.alloc(0);
  #mismatch = false;
  #expectedBytes = 0;
  #replyBytes = 0;

  connect(): this {
    queueMicrotask(() => this.emit("connect"));
    return this;
  }

  setNoDelay(): this {
    return this;
  }

  _read(): void {}

  _write(
    chunk: Buffer,
    _encoding: BufferEncoding,
    done: (error?: Error) => void,
  ): void {
    if (
      chunk.length > this.#remaining.length ||
      !chunk.equals(this.#remaining.subarray(0, chunk.length))
    ) {
      this.#mismatch = true;
      done(new Error("Unexpected fixture write"));
      return;
    }

    this.#remaining.subarray(0, chunk.length).fill(0);
    this.#remaining = this.#remaining.subarray(chunk.length);
    done();
  }

  _destroy(error: Error | null, done: (error: Error | null) => void): void {
    this.#mismatch ||= this.#remaining.length !== 0;
    this.#remaining.fill(0);
    this.#remaining = Buffer.alloc(0);
    done(error);
  }

  expectWrite(...frames: Buffer[]): void {
    this.assertWritten();
    const size = boundedSize(frames, this.#expectedBytes);
    this.#remaining = Buffer.concat(frames, size);
    this.#expectedBytes += size;
  }

  assertWritten(): void {
    if (this.#mismatch || this.#remaining.length !== 0) {
      throw new Error("Fixture write did not match");
    }
  }

  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event !== "data") return super.emit(event, ...args);
    try {
      return super.emit(event, ...args);
    } catch {
      // The driver's synchronous parser can throw on immediate or buffered
      // delivery. Close the connection without forwarding the parser cause.
      this.destroy();
      return false;
    }
  }

  reply(...frames: Buffer[]): void {
    this.assertWritten();
    const size = boundedSize(frames, this.#replyBytes);
    const bytes = Buffer.concat(frames, size);
    this.#replyBytes += size;
    // Split the first protocol header and coalesce any following messages.
    this.push(bytes.subarray(0, 2));
    this.push(bytes.subarray(2));
  }
}
