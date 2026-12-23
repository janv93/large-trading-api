import { createSocket, Socket } from 'dgram';
import { lookup } from 'dns/promises';
import { once } from 'events';
import { getEnvironmentData, setEnvironmentData } from 'worker_threads';
import { MS_PER_SECOND, NS_PER_MS } from '@constants';

class Clock {
  private internetTimeOffset?: number;
  private readonly OFFSET_ENVIRONMENT_KEY = 'internetTimeOffset';
  private readonly NTP_SERVER = 'pool.ntp.org';
  private readonly NTP_TIMEOUT_MS = 5000;

  public constructor() {
    const inheritedOffset: unknown = getEnvironmentData(this.OFFSET_ENVIRONMENT_KEY);
    if (typeof inheritedOffset === 'number') this.internetTimeOffset = inheritedOffset;
  }

  public now(): number {
    if (this.internetTimeOffset === undefined) throw new Error('The clock has not been synced with internet time');
    return Math.floor(this.getMonotonicTime() + this.internetTimeOffset);
  }

  public async syncWithInternetTime(): Promise<void> {
    const socket: Socket = createSocket('udp4');

    try {
      const { address } = await lookup(this.NTP_SERVER, { family: 4 });
      const responseReceived: Promise<Buffer[]> = once(socket, 'message', { signal: AbortSignal.timeout(this.NTP_TIMEOUT_MS) });
      const sentTime: number = this.getMonotonicTime();
      socket.send(this.createNtpRequest(), 123, address);
      const [response]: Buffer[] = await responseReceived;
      const receivedTime: number = this.getMonotonicTime();
      if (response.readUInt8(1) === 0) throw new Error(`${this.NTP_SERVER} refused to send the time`);
      const serverTime: number = (this.readNtpTime(response, 32) + this.readNtpTime(response, 40)) / 2;
      this.internetTimeOffset = serverTime - (sentTime + receivedTime) / 2;
      setEnvironmentData(this.OFFSET_ENVIRONMENT_KEY, this.internetTimeOffset);
    } catch (err: any) {
      throw err.name === 'AbortError'
        ? new Error(`${this.NTP_SERVER} did not answer within ${this.NTP_TIMEOUT_MS / MS_PER_SECOND} s`)
        : err;
    } finally {
      socket.close();
    }
  }

  private getMonotonicTime(): number {
    return Number(process.hrtime.bigint()) / NS_PER_MS;
  }

  private createNtpRequest(): Buffer {
    const request: Buffer = Buffer.alloc(48);
    request.writeUInt8(0x1b, 0);
    return request;
  }

  private readNtpTime(response: Buffer, byteOffset: number): number {
    const seconds: number = response.readUInt32BE(byteOffset);
    const secondsFraction: number = response.readUInt32BE(byteOffset + 4) / 2 ** 32;
    const secondsSince1900: number = seconds < 2 ** 31 ? seconds + 2 ** 32 : seconds;
    return (secondsSince1900 - 2_208_988_800 + secondsFraction) * MS_PER_SECOND;
  }
}

export default new Clock();
