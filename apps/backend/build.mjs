import { parseSync } from '@swc/core';
import { build } from 'esbuild';
import { cpSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = dirname(fileURLToPath(import.meta.url));
const outputDir = process.argv[2] ?? '../../dist/apps/backend';
const sourceFiles = readdirSync(join(projectDir, 'src'), { recursive: true });
// Strategies need separate files because the application discovers them at runtime.
const strategyEntries = [];
// Singleton instances must not be recreated inside each bundle.
const singletonEntries = [];

for (const file of sourceFiles) {
  if (!file.endsWith('.ts') || file.endsWith('.d.ts')) continue;

  const entry = join('src', file);

  if (file.replaceAll('\\', '/').startsWith('strategies/')) strategyEntries.push(entry);

  const source = parseSync(readFileSync(join(projectDir, entry), 'utf8'), { syntax: 'typescript' });

  if (source.body.some((statement) => statement.type === 'ExportDefaultExpression' && statement.expression.type === 'NewExpression')) {
    singletonEntries.push(entry);
  }
}

// Keep singletons shared. Controllers, the strategy registry and the tick patterns find the files they load relative to their own path, so each keeps its path.
const sharedEntries = [
  ...singletonEntries,
  'src/backtesting/live/live.ts',
  'src/backtesting/backtest-pool/backtest-pool.ts',
  'src/backtesting/tick-simulation/tick-patterns.ts',
  'src/routes/strategy-registry.ts',
];
// Worker threads launch files directly, so each needs its own bundle.
const WORKER_ENTRIES = ['src/backtesting/live/worker.ts', 'src/backtesting/backtest-pool/worker.ts'];
const sharedModules = new Set(sharedEntries.map((entry) => resolve(projectDir, entry)));
const entryPoints = [...new Set(['src/app.ts', ...WORKER_ENTRIES, ...sharedEntries, ...strategyEntries])];

await Promise.all(
  entryPoints.map((entryPoint) =>
    build({
      absWorkingDir: projectDir,
      entryPoints: [entryPoint],
      outbase: 'src',
      outdir: outputDir,
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      packages: 'external',
      tsconfig: 'tsconfig.json',
      keepNames: true,
      sourcemap: true,
      logLevel: 'warning',
      plugins: [
        {
          name: 'shared-module-entry-points',
          setup(build) {
            build.onResolve({ filter: /^[.@]/ }, async (args) => {
              if (args.kind === 'entry-point' || args.pluginData?.resolvingSharedImport) return;

              const resolution = await build.resolve(args.path, {
                kind: args.kind,
                resolveDir: args.resolveDir,
                importer: args.importer,
                namespace: args.namespace,
                pluginData: { resolvingSharedImport: true },
              });

              if (!sharedModules.has(resolution.path)) return;

              const modulePath = relative(dirname(resolve(projectDir, entryPoint)), resolution.path)
                .replace(/\.ts$/, '')
                .replaceAll('\\', '/');

              return {
                path: `${modulePath.startsWith('.') ? '' : './'}${modulePath}.js`,
                external: true,
              };
            });
          },
        },
      ],
    }),
  ),
);

const TICK_PATTERN_FILE = 'backtesting/tick-simulation/tick-patterns.json.gz';
cpSync(join(projectDir, 'src', TICK_PATTERN_FILE), resolve(projectDir, outputDir, TICK_PATTERN_FILE));
