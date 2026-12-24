import { describe, expect, it, jest } from '@jest/globals';
import { FRAME_HEADER_BYTES, FrameType, getFrameContentLength, getFrameType } from '@shared';
import { writeFrame } from '@utils';
import { PassThrough } from 'stream';

describe('frames', () => {
  it.each([
    [FrameType.Heartbeat, undefined],
    [FrameType.Bars, Uint8Array.from({ length: 70_000 }, (_, i) => i)],
    [FrameType.Error, new TextEncoder().encode('Größe fehlt')],
  ])('states the type and length of its content (%s)', (type, content) => {
    const output = new PassThrough();
    writeFrame(output, type, content);
    const frame: Buffer = output.read();
    const header: Buffer = frame.subarray(0, FRAME_HEADER_BYTES);

    expect(getFrameType(header)).toBe(type);
    expect(getFrameContentLength(header)).toBe(content?.length ?? 0);
    expect(new Uint8Array(frame.subarray(FRAME_HEADER_BYTES))).toEqual(content ?? new Uint8Array());
  });

  it('tells whether the output can take more', () => {
    const output = new PassThrough({ highWaterMark: 1000 });
    const write = jest.spyOn(output, 'write');

    expect(writeFrame(output, FrameType.Bars, new Uint8Array(100))).toBe(true);
    expect(writeFrame(output, FrameType.Bars, new Uint8Array(1000))).toBe(false);
    expect(write).toHaveBeenCalled();
  });
});
