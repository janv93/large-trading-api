import { Application } from 'express';
import Handlers from './handlers';

export function registerRoutes(app: Application, handlers: Handlers): void {
  app.post('/backtest', handlers.startBacktest);
  app.post('/live', handlers.startLive);
  app.post('/stop/:runId', handlers.stopRun);
  app.get('/symbols', handlers.getSymbols);
  app.get('/strategies', handlers.getStrategies);
  app.get('/connection', handlers.keepConnectionOpen);
}
