import { build } from 'esbuild';
import path from 'node:path';

const repositoryRoot = path.resolve(import.meta.dirname, '..', '..');
export const TICK_SIMULATION_FOLDER = path.join(repositoryRoot, 'apps/backend/src/backtesting/tick-simulation');
export const SHARED_FOLDER = path.join(repositoryRoot, 'libs/shared/src');

export async function importAppModule(folder, fileName) {
  const entryPoint = path.join(folder, fileName);
  const { outputFiles } = await build({ entryPoints: [entryPoint], bundle: true, format: 'esm', write: false });
  return import(`data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`);
}
