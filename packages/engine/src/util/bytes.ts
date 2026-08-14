/** Growable binary writer — used by world digests now, wire codecs in M4. */
const TEXT_ENCODER = new TextEncoder()

export class ByteWriter {
  private buf: ArrayBuffer
  private view: DataView
  private bytes: Uint8Array
  private len = 0

  constructor(capacity = 4096) {
    this.buf = new ArrayBuffer(capacity)
    this.view = new DataView(this.buf)
    this.bytes = new Uint8Array(this.buf)
  }

  private ensure(n: number): void {
    if (this.len + n <= this.bytes.length) return
    let cap = this.bytes.length * 2
    while (cap < this.len + n) cap *= 2
    const next = new ArrayBuffer(cap)
    new Uint8Array(next).set(this.bytes.subarray(0, this.len))
    this.buf = next
    this.view = new DataView(next)
    this.bytes = new Uint8Array(next)
  }

  u8(v: number): void {
    this.ensure(1)
    this.view.setUint8(this.len, v)
    this.len += 1
  }

  u16(v: number): void {
    this.ensure(2)
    this.view.setUint16(this.len, v & 0xffff, true)
    this.len += 2
  }

  u32(v: number): void {
    this.ensure(4)
    this.view.setUint32(this.len, v >>> 0, true)
    this.len += 4
  }

  f32(v: number): void {
    this.ensure(4)
    this.view.setFloat32(this.len, v, true)
    this.len += 4
  }

  i32(v: number): void {
    this.ensure(4)
    this.view.setInt32(this.len, v | 0, true)
    this.len += 4
  }

  f64(v: number): void {
    this.ensure(8)
    this.view.setFloat64(this.len, v, true)
    this.len += 8
  }

  bytesRaw(data: Uint8Array): void {
    this.ensure(data.length)
    this.bytes.set(data, this.len)
    this.len += data.length
  }

  utf8(s: string): void {
    const encoded = TEXT_ENCODER.encode(s)
    this.u32(encoded.length)
    this.ensure(encoded.length)
    this.bytes.set(encoded, this.len)
    this.len += encoded.length
  }

  finish(): Uint8Array {
    return this.bytes.subarray(0, this.len)
  }
}

export class ByteReader {
  private view: DataView
  private pos = 0

  constructor(bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get remaining(): number {
    return this.view.byteLength - this.pos
  }

  u8(): number {
    const v = this.view.getUint8(this.pos)
    this.pos += 1
    return v
  }

  u16(): number {
    const v = this.view.getUint16(this.pos, true)
    this.pos += 2
    return v
  }

  u32(): number {
    const v = this.view.getUint32(this.pos, true)
    this.pos += 4
    return v
  }

  i32(): number {
    const v = this.view.getInt32(this.pos, true)
    this.pos += 4
    return v
  }

  f32(): number {
    const v = this.view.getFloat32(this.pos, true)
    this.pos += 4
    return v
  }

  f64(): number {
    const v = this.view.getFloat64(this.pos, true)
    this.pos += 8
    return v
  }
}
