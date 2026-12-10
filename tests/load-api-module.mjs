import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const moduleSources = new Map();

export const createSourceLoader = ({ runtimeEnv, buildEnv, console = globalThis.console, moduleOverrides = {} } = {}) => {
  const modules = new Map();
  const load = (url) => {
    if (modules.has(url.href)) return modules.get(url.href);

    if (!moduleSources.has(url.href)) {
      const source = readFileSync(url, 'utf8').replaceAll('import.meta.env', 'buildEnv');
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2023,
          esModuleInterop: true,
          jsx: ts.JsxEmit.ReactJSX,
        },
      });
      moduleSources.set(url.href, outputText);
    }

    const exports = {};
    const requireModule = (name) => {
      const override = moduleOverrides[name];
      if (override != null) {
        if (name === '@tanstack/react-query' && typeof override === 'object') {
          return { ...require(name), ...override };
        }
        return override;
      }
      if (name.startsWith('@/')) return load(resolveSource(name.slice(2), sourceRoot));
      if (name.startsWith('.')) return load(resolveSource(name, url));
      return require(name);
    };
    modules.set(url.href, exports);
    new Function('exports', 'require', 'window', 'buildEnv', 'console', moduleSources.get(url.href))(
      exports,
      requireModule,
      { _env_: runtimeEnv },
      buildEnv,
      console
    );
    return exports;
  };

  return (name) => load(resolveSource(name, sourceRoot));
};

const sourceRoot = new URL('../src/', import.meta.url);

const resolveSource = (name, parent) => {
  const candidates = ['.ts', '.tsx', '/index.ts', '/index.tsx'];
  const url = candidates.map((suffix) => new URL(`${name}${suffix}`, parent)).find(existsSync);
  if (!url) throw new Error(`Cannot resolve ${name} from ${parent}`);
  return url;
};

export const createApiLoader = (options) => {
  const load = createSourceLoader(options);
  return (name) => load(`api/${name}`);
};
