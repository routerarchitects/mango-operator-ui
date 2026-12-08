import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const moduleSources = new Map();

export const createApiLoader = ({ runtimeEnv, buildEnv, console = globalThis.console, moduleOverrides = {} } = {}) => {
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
        },
      });
      moduleSources.set(url.href, outputText);
    }

    const exports = {};
    const requireModule = (name) =>
      moduleOverrides[name] ?? (name.startsWith('.') ? load(new URL(`${name}.ts`, url)) : require(name));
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

  return (name) => load(new URL(`../src/api/${name}.ts`, import.meta.url));
};
