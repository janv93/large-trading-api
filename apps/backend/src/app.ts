import axios, { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import compression from 'compression';
import config from 'config';
import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import Base from './base';
import clientDisconnect from './client-disconnect';
import database from './data/database';
import alpaca from './exchanges/alpaca';
import Routes from './routes';

class App extends Base {
  public app: express.Application;
  private routes: Routes;

  constructor() {
    super();
    this.app = express();
    this.routes = new Routes();
    this.config();
    this.route();
  }

  public async start(): Promise<void> {
    this.log('Initializing App');
    this.warnIfClockIsOff();

    const [serverStarted, totalDeleted]: [Server, number | null, void] = await Promise.all([
      this.startServer(),
      database.deleteOutdatedBars(),
      alpaca.deleteStockSplitSymbols(),
    ]);

    if (totalDeleted) {
      this.log(`${totalDeleted} outdated bars deleted`);
    }

    const addressInfo: AddressInfo = serverStarted.address() as AddressInfo;
    const address: string = addressInfo.address === '::' ? 'localhost' : addressInfo.address;
    const port: number = addressInfo.port;

    this.log(`Server is listening on ${address}:${port}`);
    this.log('App initialized');
  }

  private config(): void {
    this.app.use(compression());
    this.app.use(express.json({ limit: '50mb' }));

    this.app.use((_req: Request, res: Response, next: NextFunction) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Methods', 'GET,PUT,POST,DELETE');
      res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
      next();
    });

    axios.interceptors.request.use((requestConfig: InternalAxiosRequestConfig) => ({
      ...requestConfig,
      signal:
        requestConfig.signal instanceof AbortSignal
          ? AbortSignal.any([requestConfig.signal, clientDisconnect.signal])
          : clientDisconnect.signal,
    }));
  }

  private route(): void {
    this.app.post(
      '/backtest',
      this.handle((req, res) => this.routes.backtest(req, res)),
    );
    this.app.post(
      '/live',
      this.handle((req, res) => this.routes.handleLive(req, res)),
    );
    this.app.get(
      '/symbols',
      this.handle((req, res) => this.routes.getSymbols(req, res)),
    );
    this.app.get(
      '/strategies',
      this.handle((_req, res) => this.routes.getStrategies(res)),
    );
  }

  private handle(fn: (req: Request, res: Response) => void | Promise<void>) {
    return async (req: Request, res: Response): Promise<void> => {
      this.log(req.originalUrl);
      const abortController = new AbortController();
      res.once('close', () => abortController.abort());

      try {
        await clientDisconnect.run(abortController.signal, () => fn(req, res));
      } catch (err) {
        if (!abortController.signal.aborted) {
          const origin = err instanceof Error ? err.stack?.split('\n')[1]?.trim() : undefined;
          this.log(`Error on ${req.originalUrl}: ${err}${origin ? ` (${origin})` : ''}`);
          res.write(JSON.stringify({ error: this.getErrorMessage(err) }) + '\n');
        }
      } finally {
        if (abortController.signal.aborted && !res.writableEnded) this.log(`Stopped ${req.originalUrl}`);
        res.end();
      }
    };
  }

  private startServer(): Promise<Server> {
    return new Promise((resolve) => {
      const server: Server = this.app.listen((config as any).port, () => {
        resolve(server);
      });
    });
  }

  /** live mode completes bars by the system clock, so a clock that is off ignores prices at every bar boundary */
  private async warnIfClockIsOff(): Promise<void> {
    try {
      const sentTime: number = Date.now();
      const response: AxiosResponse = await axios.head('https://www.google.com');
      const middleOfRequest: number = (sentTime + Date.now()) / 2;
      const middleOfServerSecond: number = Date.parse(response.headers.date) + 500;
      const offsetSeconds: number = (middleOfRequest - middleOfServerSecond) / 1000;

      if (Math.abs(offsetSeconds) > 1) {
        this.logErr(
          `System clock is ${Math.abs(offsetSeconds).toFixed(1)} s ${offsetSeconds > 0 ? 'ahead' : 'behind'}. Enable automatic time sync.`,
        );
      }
    } catch (err: any) {
      this.logErr(`Could not check the system clock: ${err.message}`);
    }
  }
}

const myApp = new App();
myApp.start();
