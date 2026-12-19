import { LogLevel } from '@interfaces';

class Logger {
  private logLevel: LogLevel = LogLevel.Default;
  private progressActive = false;
  private lastLoggedPercent = -1;
  // saving original console log is necessary to prevent recursive overrides
  private originalConsoleLog = console.log;
  private originalConsoleError = console.error;

  private colors = {
    black: '\x1b[30m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',
    orange: '\x1b[38;5;208m',
    purple: '\x1b[38;5;141m',
    lightBlue: '\x1b[38;5;39m',
    teal: '\x1b[38;5;36m',
    reset: '\x1b[0m',
  };

  constructor() {
    console.log = (...args: any[]) => {
      this.clearProgress();
      this.originalConsoleLog(...args);
    };

    console.error = (...args: any[]) => {
      this.clearProgress();
      this.originalConsoleError(...args);
    };
  }

  public log(...args: any[]): void {
    const caller = args.pop();

    if (this.passesLogLevelCheck(caller)) {
      console.log(this.getParentLog(caller), ...args);
    }
  }

  public logWarn(...args: any[]): void {
    const caller = args.pop();

    if (this.passesLogLevelCheck(caller)) {
      console.log(`${this.getParentLog(caller)} ${this.colors.yellow}WARN${this.colors.reset}`, ...args);
    }
  }

  public logErr(...args: any[]): void {
    const caller = args.pop();

    if (this.passesLogLevelCheck(caller)) {
      console.error(`${this.getParentLog(caller)} ${this.colors.red}ERR${this.colors.reset}`, ...args);
    }
  }

  public logProgress(percent: number, caller: string): void {
    if (this.passesLogLevelCheck(caller)) {
      // progress bar with 20 segments, each segment represents 5%
      const filledSegmentCount: number = Math.min(20, Math.floor(percent / 5));
      const bar: string = '█'.repeat(filledSegmentCount) + '░'.repeat(20 - filledSegmentCount);
      const roundedPercent: number = Math.round(percent);

      if (percent >= 100) {
        process.stdout.write(`\x1b[2K\r\x1b[?25h`);
        this.progressActive = false;
        this.lastLoggedPercent = -1;
      } else if (roundedPercent !== this.lastLoggedPercent) {
        this.progressActive = true;
        this.lastLoggedPercent = roundedPercent;
        process.stdout.write(`\x1b[?25l\x1b[?7l\x1b[2K\r${this.getParentLog(caller)} ${bar} ${roundedPercent}%\x1b[?7h`);
      }
    }
  }

  private getParentLog(caller: string): string {
    const maxLength = 15;
    let color: string;

    switch (caller) {
      case 'App':
        color = this.colors.blue;
        break;
      case 'Routes':
        color = this.colors.magenta;
        break;
      case 'Database':
        color = this.colors.green;
        break;
      case 'Alpaca':
        color = this.colors.purple;
        break;
      case 'Backtester':
        color = this.colors.cyan;
        break;
      case 'Binance':
        color = this.colors.lightBlue;
        break;
      case 'Kucoin':
        color = this.colors.teal;
        break;
      case 'Coinmarketcap':
        color = this.colors.yellow;
        break;
      default:
        color = this.colors.white;
        break;
    }

    const paddedName = caller
      .toUpperCase()
      .slice(0, maxLength - 2)
      .padEnd(maxLength);
    return `${color}${paddedName}|${this.colors.reset}`;
  }

  private clearProgress(): void {
    if (this.progressActive) {
      process.stdout.write('\x1b[2K\r\x1b[?25h');
      this.progressActive = false;
      this.lastLoggedPercent = -1; // force a redraw below the log instead of waiting for the next whole percent
    }
  }

  private passesLogLevelCheck(caller: string): boolean {
    return this.logLevel !== LogLevel.NoDb || caller !== 'Database';
  }
}

export default new Logger(); // singleton
