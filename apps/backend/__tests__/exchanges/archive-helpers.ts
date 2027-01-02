import { deflateRawSync } from 'zlib';

export function createZipFile(csv: string): Buffer {
  const FILE_NAME: Buffer = Buffer.from('bars.csv');
  const EXTRA_FIELD: Buffer = Buffer.alloc(9);
  const CENTRAL_DIRECTORY: Buffer = Buffer.from('PK\x01\x02');
  const header: Buffer = Buffer.alloc(30);
  header.write('PK\x03\x04');
  header.writeUInt16LE(FILE_NAME.length, 26);
  header.writeUInt16LE(EXTRA_FIELD.length, 28);
  return Buffer.concat([header, FILE_NAME, EXTRA_FIELD, deflateRawSync(csv), CENTRAL_DIRECTORY]);
}
