import { LogLevel } from '@interfaces';

class Logger {
  private readonly LOG_LEVEL: LogLevel = LogLevel.Default;
  private progressActive = false;
  private lastLoggedPercent = -1;
  // saving original console log is necessary to prevent recursive overrides
  private originalConsoleLog = console.log;
  private originalConsoleError = console.error;

  private readonly COLORS = {
    black: '\x1b[30m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    white: '\x1b[37m',
    pink: '\x1b[38;5;218m',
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
      console.log(`${this.getParentLog(caller)} ${this.COLORS.yellow}WARN${this.COLORS.reset}`, ...args);
    }
  }

  public logErr(...args: any[]): void {
    const caller = args.pop();

    if (this.passesLogLevelCheck(caller)) {
      console.error(`${this.getParentLog(caller)} ${this.COLORS.red}ERR${this.COLORS.reset}`, ...args);
    }
  }

  public logProgress(percent: number, caller: string): void {
    if (this.passesLogLevelCheck(caller)) {
      // progress bar with 20 segments, each segment represents 5%
      const filledSegmentCount: number = Math.min(20, Math.floor(percent / 5));
      const progressBar: string = '█'.repeat(filledSegmentCount) + '░'.repeat(20 - filledSegmentCount);
      const roundedPercent: number = Math.round(percent);

      if (percent >= 100) {
        process.stdout.write(`\x1b[2K\r\x1b[?25h`);
        this.progressActive = false;
        this.lastLoggedPercent = -1;
      } else if (roundedPercent !== this.lastLoggedPercent) {
        this.progressActive = true;
        this.lastLoggedPercent = roundedPercent;
        process.stdout.write(`\x1b[?25l\x1b[?7l\x1b[2K\r${this.getParentLog(caller)} ${progressBar} ${roundedPercent}%\x1b[?7h`);
      }
    }
  }

  private getParentLog(caller: string): string {
    const MAX_LENGTH = 15;
    let color: string;

    // yellow and orange are left out so that names are not confused with warnings
    switch (caller) {
      case 'App':
      case 'Handlers':
      case 'StrategyRegistry':
        color = this.COLORS.blue;
        break;
      case 'Database':
      case 'DatabaseMigrations':
        color = this.COLORS.green;
        break;
      case 'Alpaca':
        color = this.COLORS.purple;
        break;
      case 'BacktestPool':
      case 'AutoParams':
      case 'Live':
        color = this.COLORS.cyan;
        break;
      case 'Binance':
        color = this.COLORS.lightBlue;
        break;
      case 'Kucoin':
        color = this.COLORS.teal;
        break;
      case 'Coinmarketcap':
        color = this.COLORS.pink;
        break;
      default:
        color = this.COLORS.white;
        break;
    }

    const paddedName = caller
      .toUpperCase()
      .slice(0, MAX_LENGTH - 2)
      .padEnd(MAX_LENGTH);
    return `${color}${paddedName}|${this.COLORS.reset}`;
  }

  private clearProgress(): void {
    if (this.progressActive) {
      process.stdout.write('\x1b[2K\r\x1b[?25h');
      this.progressActive = false;
      this.lastLoggedPercent = -1; // force a redraw below the log instead of waiting for the next whole percent
    }
  }

  private passesLogLevelCheck(caller: string): boolean {
    return this.LOG_LEVEL !== LogLevel.NoDb || caller !== 'Database';
  }
}

export default new Logger();
