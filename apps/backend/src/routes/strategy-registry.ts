import { RegisteredStrategy } from '@interfaces';
import { StrategyDefinition } from '@shared';
import * as fs from 'fs';
import * as path from 'path';
import Base from '../base';
import Strategy from '../strategy';

export default class StrategyRegistry extends Base {
  private readonly strategiesByName = new Map<string, RegisteredStrategy>();

  constructor() {
    super();
    this.loadStrategiesFromDirectory(path.join(__dirname, '..', 'strategies'));
  }

  public getDefinitions(): StrategyDefinition[] {
    return Array.from(this.strategiesByName.values(), (strategy) => strategy.definition);
  }

  public getModulePath(strategyName: string): string {
    const strategy = this.strategiesByName.get(strategyName);
    if (!strategy) throw new Error(`invalid strategy ${strategyName}`);
    return strategy.strategyModulePath;
  }

  private loadStrategiesFromDirectory(directoryPath: string): void {
    const entries = fs.readdirSync(directoryPath, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(directoryPath, entry.name);

      if (entry.isDirectory()) {
        this.loadStrategiesFromDirectory(fullPath);
      } else if (entry.name.endsWith('.js')) {
        this.loadStrategy(fullPath);
      }
    }
  }

  private loadStrategy(strategyModulePath: string): void {
    try {
      const strategyClass = require(strategyModulePath).default;

      if (typeof strategyClass === 'function' && strategyClass.name) {
        const name = strategyClass.name.charAt(0).toLowerCase() + strategyClass.name.slice(1);
        const strategy: Strategy = new strategyClass();
        const defaults = { params: strategy.defaultParams, autoParamsRanges: strategy.defaultAutoParamsRanges };
        this.strategiesByName.set(name, { definition: { name, defaults }, strategyModulePath });
      }
    } catch (err) {
      this.logErr(`Failed to load strategy from ${strategyModulePath}:`, err);
      throw err;
    }
  }
}
