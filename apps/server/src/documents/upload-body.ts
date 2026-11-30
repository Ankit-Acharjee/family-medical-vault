import { Buffer } from 'node:buffer';
import { HttpException } from '@nestjs/common';
import { maximumDocumentBytes } from '@fmv/contracts';

type UploadStream = AsyncIterable<Buffer | Uint8Array | string> & {
  destroy(): unknown;
};

// Per-process admission, held through storage IO as intake copies the original.
// This bounds retained upload bodies, not total process RSS or cluster capacity.
export class UploadBodyAdmission {
  private active = 0;
  private reserved = 0;
  constructor(
    private readonly slots = 2,
    private readonly maximumBytes = maximumDocumentBytes,
    private readonly deadlineMs = 120_000,
  ) {}
  async receive<T>(
    request: UploadStream,
    expected: number,
    consume: (body: Buffer) => Promise<T>,
  ): Promise<T> {
    if (
      !Number.isSafeInteger(expected) ||
      expected < 1 ||
      expected > maximumDocumentBytes
    )
      throw new HttpException('Document operation unavailable', 400);
    if (
      this.active >= this.slots ||
      this.reserved + expected > this.maximumBytes
    )
      throw new HttpException('Upload capacity temporarily unavailable', 503);
    this.active++;
    this.reserved += expected;
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      request.destroy();
    }, this.deadlineMs);
    deadline.unref();
    try {
      const body = Buffer.allocUnsafe(expected);
      let offset = 0;
      for await (const chunk of request) {
        if (timedOut) throw new HttpException('Upload unavailable', 503);
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes.length > expected - offset)
          throw new HttpException('Too large', 413);
        bytes.copy(body, offset);
        offset += bytes.length;
      }
      if (timedOut) throw new HttpException('Upload unavailable', 503);
      if (offset !== expected)
        throw new HttpException('Document operation unavailable', 400);
      clearTimeout(deadline);
      return await consume(body);
    } finally {
      clearTimeout(deadline);
      this.active--;
      this.reserved -= expected;
    }
  }
}
