/**
 * The layer rules of `docs/CONVENTIONS.md` §4.3, checked over the import graph.
 *
 * A rule that is only half migrated would fail the build for the whole repo,
 * so this file states what it enforces and, at the end, what is still to come.
 *
 * The graph is read from the sources, not from a hand-written list, so a new
 * file cannot opt out of the rules by not being mentioned here.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SRC_ROOT = resolve(process.cwd(), 'src');

/** One module of the import graph. */
interface Module {
  /** The modules it imports at runtime: a cycle here breaks the module init. */
  runtime: string[];
  /** The modules it imports, type-only edges included. */
  all: string[];
  /** The packages it imports, with their version or sub-path. */
  packages: string[];
}

/** A static import or re-export, with the specifier and whether it is type-only. */
const IMPORT_RE = /^\s*(?:import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm;

/** A side-effect import: `import './setup.js'`. */
const BARE_IMPORT_RE = /^\s*import\s+['"]([^'"]+)['"]/gm;

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) files.push(full);
  }
  return files;
}

/** The path of a file relative to `src/`, with forward slashes. */
function modulePath(file: string): string {
  return relative(SRC_ROOT, file).split(/[\\/]/).join('/');
}

/** The imports of one file, resolved to module paths inside `src/`. */
function importsOf(file: string, known: Set<string>): Module {
  const text = readFileSync(file, 'utf8');
  const runtime: string[] = [];
  const all: string[] = [];
  const packages: string[] = [];

  const collect = (specifier: string, typeOnly: boolean): void => {
    if (!specifier.startsWith('.')) {
      packages.push(specifier);
      return;
    }
    const resolved = resolve(dirname(file), specifier).replace(/\.js$/, '.ts');
    const target = modulePath(resolved);
    if (!known.has(target)) return;
    all.push(target);
    if (!typeOnly) runtime.push(target);
  };

  let match: RegExpExecArray | null;
  IMPORT_RE.lastIndex = 0;
  while ((match = IMPORT_RE.exec(text)) !== null) {
    collect(match[2] ?? '', match[1] !== undefined);
  }
  BARE_IMPORT_RE.lastIndex = 0;
  while ((match = BARE_IMPORT_RE.exec(text)) !== null) {
    collect(match[1] ?? '', false);
  }

  return { runtime, all, packages };
}

/**
 * One rule of the layer table.
 *
 * `from` and `to` are directories under `src/`; a module inside `from` may not
 * import a module inside `to`. The external packages are the ones the table
 * names next to the directories.
 */
interface LayerRule {
  from: string[];
  to: string[];
  packages?: string[];
}

const LAYER_RULES: LayerRule[] = [
  {
    // Entrypoint adapters: the jobs and the commands must not know the database.
    from: ['commands', 'jobs', 'events'],
    to: ['db', 'repositories'],
  },
  {
    // Ports hold interfaces, never an implementation.
    from: ['ports'],
    to: ['db', 'repositories'],
    packages: ['discord.js'],
  },
  {
    // Repositories read and write tables; they know no use case.
    from: ['repositories'],
    to: ['application', 'services', 'commands', 'jobs', 'events', 'ui'],
    packages: ['discord.js'],
  },
  {
    // The application layer holds use cases, not Discord or view code.
    from: ['application', 'services'],
    to: ['ui'],
    packages: ['discord.js'],
  },
  {
    // A view never reaches for a repository.
    from: ['ui'],
    to: ['repositories'],
  },
  {
    // A view reads domain shapes, never an application service.
    from: ['ui'],
    to: ['services'],
  },
  {
    // The domain decides on values it is handed: no database, no adapter, no view.
    from: ['domain'],
    to: [
      'application',
      'services',
      'repositories',
      'commands',
      'jobs',
      'events',
      'ui',
      'db',
      'cache',
    ],
    packages: ['discord.js', 'pg', 'ioredis'],
  },
  {
    // The SQL channel: only the repositories (and `src/db/` itself) may reach a table.
    from: ['application', 'services', 'domain', 'ui', 'cache', 'utils', 'ports'],
    to: ['db'],
  },
];

/** The imports of one module, as the pairs the rules are checked against. */
function isInside(module: string, directory: string): boolean {
  return module === directory || module.startsWith(`${directory}/`);
}

function buildGraph(): Map<string, Module> {
  const files = sourceFiles(SRC_ROOT);
  const known = new Set(files.map(modulePath));
  const graph = new Map<string, Module>();
  for (const file of files) {
    graph.set(modulePath(file), importsOf(file, known));
  }
  return graph;
}

/** Every import cycle of the runtime edges, as the path that closes it. */
function findCycles(graph: Map<string, Module>): string[][] {
  const cycles: string[][] = [];
  const done = new Set<string>();
  const stack: string[] = [];

  const walk = (module: string): void => {
    if (done.has(module)) return;
    stack.push(module);
    for (const next of graph.get(module)?.runtime ?? []) {
      const at = stack.indexOf(next);
      if (at >= 0) {
        cycles.push([...stack.slice(at), next]);
        continue;
      }
      walk(next);
    }
    stack.pop();
    done.add(module);
  };

  for (const module of graph.keys()) walk(module);
  return cycles;
}

describe('the layer rules of docs/CONVENTIONS.md §4.3', () => {
  const graph = buildGraph();

  it('has no import cycle', () => {
    const cycles = findCycles(graph);
    expect(cycles.map((cycle) => cycle.join(' -> '))).toEqual([]);
  });

  for (const rule of LAYER_RULES) {
    it(`lets ${rule.from.join('/')} import neither ${rule.to.join('/')} nor ${(rule.packages ?? []).join(', ')}`, () => {
      const offences: string[] = [];

      for (const [module, imports] of graph) {
        if (!rule.from.some((directory) => isInside(module, directory))) continue;

        for (const target of imports.all) {
          if (rule.to.some((directory) => isInside(target, directory))) {
            offences.push(`${module} imports ${target}`);
          }
        }

        for (const specifier of imports.packages ?? []) {
          if (rule.packages?.includes(specifier)) {
            offences.push(`${module} imports ${specifier}`);
          }
        }
      }

      expect(offences).toEqual([]);
    });
  }
  it('keeps src/domain/ free of the clock and of randomness', () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(SRC_ROOT)) {
      const module = modulePath(file);
      if (!isInside(module, 'domain')) continue;

      const text = readFileSync(file, 'utf8');
      for (const needle of ['Date.now(', 'Math.random(', 'new Date()', 'process.env']) {
        if (text.includes(needle)) offenders.push(`${module} uses ${needle}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});

/*
 * One rule of §4.3 is not checked yet: "no service imports a service". Five
 * runtime edges still compose one use case out of another — `MarketService` →
 * `IdleClansApi` and `SnapshotStore`, `featureBuild.service` → `TradeBuckets`
 * and `MarketIndex`, `MarketIndex` → `TradeBuckets`. Ending them means moving
 * the row shaping out of those services into the domain and deleting their
 * now-unused public reads, which is a wave of its own.
 */
