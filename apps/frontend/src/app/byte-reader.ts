export class ByteReader {
  private chunk: Uint8Array = new Uint8Array();

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

  public async hasMoreBytes(): Promise<boolean> {
    while (!this.chunk.length) {
      const { done, value } = await this.reader.read();
      if (done) return false;
      this.chunk = value;
    }

    return true;
  }

  public async readBytes(byteCount: number): Promise<Uint8Array> {
    const bytes = new Uint8Array(byteCount);
    let readByteCount: number = 0;

    while (readByteCount < byteCount) {
      if (!(await this.hasMoreBytes())) throw new Error('The backend closed the connection too early.');
      const nextBytes: Uint8Array = this.chunk.subarray(0, byteCount - readByteCount);
      bytes.set(nextBytes, readByteCount);
      this.chunk = this.chunk.subarray(nextBytes.length);
      readByteCount += nextBytes.length;
    }

    return bytes;
  }

  public cancel(): Promise<void> {
    return this.reader.cancel();
  }
}
