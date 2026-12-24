import { FrameType } from './interfaces';

export const FRAME_HEADER_BYTES = 5;

export function encodeFrameHeader(type: FrameType, contentLength: number): Uint8Array {
  const header = new Uint8Array(FRAME_HEADER_BYTES);
  const view = new DataView(header.buffer);
  view.setUint8(0, type);
  view.setUint32(1, contentLength);
  return header;
}

export function getFrameType(header: Uint8Array): FrameType {
  return header[0];
}

export function getFrameContentLength(header: Uint8Array): number {
  return new DataView(header.buffer, header.byteOffset).getUint32(1);
}
