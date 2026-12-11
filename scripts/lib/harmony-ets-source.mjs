import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';
import { resolveHarmonyTool } from './harmony-toolchain.mjs';

/** Read-only source parsing with the installed Harmony SDK grammar. */
export function createHarmonyEtsParser({ cwd = process.cwd() } = {}) {
  const etsLoader = resolveHarmonyTool('etsLoader', { cwd });
  const require = createRequire(import.meta.url);
  const ts = require(`${etsLoader}/node_modules/typescript`);
  const baseOptions = require(`${etsLoader}/lib/ets_checker.js`).compilerOptions;
  const extensionPath = resolve(etsLoader, '../../../../hms/ets/build-tools/ets-loader/components/externalconfig.json');
  const extensions = existsSync(extensionPath) ? JSON.parse(readFileSync(extensionPath, 'utf8')).compilerOptions.ets : undefined;
  const options = extensions === undefined ? baseOptions : {
    ...baseOptions,
    ets: {
      ...baseOptions.ets,
      components: [...new Set([...baseOptions.ets.components, ...extensions.components])],
    },
  };

  function parse(file, text = readFileSync(resolve(cwd, file), 'utf8')) {
    const kind = extname(file) === '.ets' ? ts.ScriptKind.ETS : ts.ScriptKind.TS;
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind, options);
    const errors = tree.parseDiagnostics ?? [];
    if (errors.length > 0) {
      const details = errors.map(diagnostic => {
        const line = tree.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
        return `${file}:${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`;
      });
      throw new Error(details.join('\n'));
    }
    return tree;
  }

  return { ts, parse, etsLoader };
}
