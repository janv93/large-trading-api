import axios, { InternalAxiosRequestConfig } from 'axios';
import compression from 'compression';
import config from 'config';
import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import Base from './base';
import executionContext from './execution-context';
import { FRAMES_CONTENT_TYPE } from '@constants';
import { FrameType } from '@shared';
import { clock, writeFrame } from '@utils';
import database from './data/database';
import alpaca from './exchanges/alpaca';
import Handlers from './routes/handlers';
import { registerRoutes } from './routes/routes';

class App extends Base {
  public app: express.Application;

  constructor() {
    super();
    this.app = express();
    this.config();
    this.app.use((req, res, next) => this.startRequest(req, res, next));
    registerRoutes(this.app, new Handlers());
    this.app.use((err: Error, req: Request, res: Response, next: NextFunction) => this.handleError(err, req, res, next));
  }

  public async start(): Promise<void> {
    this.log('Initializing App');
    await clock.syncWithInternetTime();
    await database.init();
    await database.runMigrations();

    if (alpaca.hasCredentials()) {
      await alpaca.init();
      await alpaca.runMigrations();
    }

    await database.deleteOutdatedBars();
    const server: Server = await this.startServer();

    const addressInfo: AddressInfo = server.address() as AddressInfo;
    const address: string = addressInfo.address === '::' ? 'localhost' : addressInfo.address;
    this.log(`Server is listening on ${address}:${addressInfo.port}`);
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
          ? AbortSignal.any([requestConfig.signal, executionContext.signal])
          : executionContext.signal,
    }));
  }

  private startRequest(req: Request, res: Response, next: NextFunction): void {
    if (req.method !== 'OPTIONS') this.log(req.originalUrl);
    const abortController = new AbortController();
    res.locals.abortController = abortController;

    res.once('close', () => {
      abortController.abort();
      if (!res.writableEnded) this.log(`Client disconnected from ${req.originalUrl}`);
    });

    executionContext.run(abortController.signal, next);
  }

  private handleError(err: Error, req: Request, res: Response, next: NextFunction): void {
    if (!res.locals.abortController) {
      next(err);
      return;
    }

    if (res.closed) return;
    const origin = err.stack?.split('\n')[1]?.trim();
    const message: string = this.getErrorMessage(err);
    this.log(`Error on ${req.originalUrl}: ${err}${origin ? ` (${origin})` : ''}`);

    if (res.getHeader('Content-Type') === FRAMES_CONTENT_TYPE) {
      writeFrame(res, FrameType.Error, new TextEncoder().encode(message));
      res.end();
    } else {
      res.end(JSON.stringify({ error: message }));
    }
  }

  private startServer(): Promise<Server> {
    return new Promise((resolve) => {
      const server: Server = this.app.listen((config as any).port, () => {
        resolve(server);
      });
    });
  }
}

const myApp = new App();

myApp.start().catch((err: Error) => {
  console.error(err.stack ?? err.message);
  process.exit(1);
});
