import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';

const COLLECTION_CTORS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Array']);
const COLLECTION_MUTATORS = new Set([
  'set', 'add', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill',
]);

function isAssignmentOperator(ts, kind) {
  return (
    kind === ts.SyntaxKind.EqualsToken ||
    kind === ts.SyntaxKind.PlusEqualsToken ||
    kind === ts.SyntaxKind.MinusEqualsToken ||
    kind === ts.SyntaxKind.AsteriskEqualsToken ||
    kind === ts.SyntaxKind.SlashEqualsToken ||
    kind === ts.SyntaxKind.PercentEqualsToken ||
    kind === ts.SyntaxKind.AmpersandEqualsToken ||
    kind === ts.SyntaxKind.BarEqualsToken ||
    kind === ts.SyntaxKind.CaretEqualsToken ||
    kind === ts.SyntaxKind.LessThanLessThanEqualsToken ||
    kind === ts.SyntaxKind.GreaterThanGreaterThanEqualsToken ||
    kind === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken
  );
}

function walkSourceFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkSourceFiles(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.ets')) out.push(full);
  }
  return out.sort();
}

function resolveRelativeTarget(etsRoot, fromRel, spec, treeMap) {
  if (!spec.startsWith('.')) return undefined;
  const base = relative(etsRoot, resolve(etsRoot, dirname(fromRel), spec)).replace(/\\/g, '/');
  for (const cand of [base, `${base}.ts`, `${base}.ets`, `${base}/index.ts`, `${base}/index.ets`]) {
    if (treeMap.has(cand)) return cand;
  }
  return undefined;
}

function isInsideNode(node, container) {
  if (!container) return false;
  return node.getStart() >= container.getStart() && node.getEnd() <= container.getEnd();
}

function isCollectionTypeOrInit(ts, typeNode, initNode) {
  if (initNode) {
    if (ts.isArrayLiteralExpression(initNode)) return true;
    if (ts.isNewExpression(initNode) && ts.isIdentifier(initNode.expression) &&
        COLLECTION_CTORS.has(initNode.expression.text)) {
      return true;
    }
  }
  if (typeNode && ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) &&
      COLLECTION_CTORS.has(typeNode.typeName.text)) {
    return true;
  }
  return Boolean(typeNode && ts.isArrayTypeNode(typeNode));
}

function hasExplicitImmutableAnnotation(ts, decl) {
  const init = decl.initializer;
  if (init && ts.isAsExpression(init) && ts.isTypeReferenceNode(init.type) &&
      ts.isIdentifier(init.type.typeName) && init.type.typeName.text === 'const') {
    return true;
  }
  if (init && ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) &&
      ts.isIdentifier(init.expression.expression) && init.expression.expression.text === 'Object' &&
      init.expression.name.text === 'freeze') {
    return true;
  }
  const typeNode = decl.type;
  if (typeNode && ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName) &&
      ['Readonly', 'ReadonlyMap', 'ReadonlySet', 'ReadonlyArray'].includes(typeNode.typeName.text)) {
    return true;
  }
  return Boolean(typeNode && ts.isTypeOperatorNode(typeNode) &&
    typeNode.operator === ts.SyntaxKind.ReadonlyKeyword);
}

function analyzeClassMutability(ts, classDecl) {
  const ctor = classDecl.members.find(m => ts.isConstructorDeclaration(m));
  const ctorBody = ctor?.body;
  const mutableFields = new Set();
  const collectionFields = new Set();

  for (const member of classDecl.members) {
    if (!ts.isPropertyDeclaration(member) || !member.name) continue;
    const isStatic = member.modifiers?.some(mod => mod.kind === ts.SyntaxKind.StaticKeyword);
    if (isStatic) continue;
    const name = member.name.getText();
    const isReadonly = member.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ReadonlyKeyword);
    if (!isReadonly) mutableFields.add(name);
    if (isCollectionTypeOrInit(ts, member.type, member.initializer)) {
      collectionFields.add(name);
    }
  }
  if (ctor) {
    for (const param of ctor.parameters) {
      const hasVisibility = param.modifiers?.some(mod =>
        [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(mod.kind));
      const isReadonly = param.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ReadonlyKeyword);
      if (hasVisibility && !isReadonly && ts.isIdentifier(param.name)) {
        mutableFields.add(param.name.text);
      }
    }
  }

  if (mutableFields.size === 0 && collectionFields.size === 0) return false;

  let mutatedOutsideCtor = false;
  function visit(node) {
    if (mutatedOutsideCtor) return;
    if (ts.isBinaryExpression(node) && isAssignmentOperator(ts, node.operatorToken.kind)) {
      if (ts.isPropertyAccessExpression(node.left) && node.left.expression.kind === ts.SyntaxKind.ThisKeyword) {
        if (mutableFields.has(node.left.name.text) && !isInsideNode(node, ctorBody)) {
          mutatedOutsideCtor = true;
          return;
        }
      }
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      if (ts.isPropertyAccessExpression(node.operand) && node.operand.expression.kind === ts.SyntaxKind.ThisKeyword &&
          mutableFields.has(node.operand.name.text) && !isInsideNode(node, ctorBody)) {
        mutatedOutsideCtor = true;
        return;
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        COLLECTION_MUTATORS.has(node.expression.name.text)) {
      const recv = node.expression.expression;
      if (ts.isPropertyAccessExpression(recv) && recv.expression.kind === ts.SyntaxKind.ThisKeyword &&
          collectionFields.has(recv.name.text)) {
        mutatedOutsideCtor = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(classDecl);
  return mutatedOutsideCtor;
}

function collectAliasedIdentifiers(ts, tree, rootName) {
  const aliases = new Set([rootName]);
  let changed = true;
  while (changed) {
    changed = false;
    function visit(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const init = node.initializer;
        if (ts.isIdentifier(init) && aliases.has(init.text) && !aliases.has(node.name.text)) {
          aliases.add(node.name.text);
          changed = true;
        }
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        if (ts.isIdentifier(node.right) && aliases.has(node.right.text) && ts.isIdentifier(node.left) && !aliases.has(node.left.text)) {
          aliases.add(node.left.text);
          changed = true;
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  return aliases;
}

function isTopLevelMutated(ts, tree, varDecl, rootName) {
  const aliases = collectAliasedIdentifiers(ts, tree, rootName);
  let mutated = false;
  const declEnd = varDecl.getEnd();

  function visit(node) {
    if (mutated) return;
    if (ts.isBinaryExpression(node) && isAssignmentOperator(ts, node.operatorToken.kind)) {
      const left = node.left;
      if (ts.isIdentifier(left) && aliases.has(left.text) && node.getStart() > declEnd) {
        mutated = true;
        return;
      }
      if ((ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) &&
          ts.isIdentifier(left.expression) && aliases.has(left.expression.text)) {
        mutated = true;
        return;
      }
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      if (ts.isIdentifier(node.operand) && aliases.has(node.operand.text)) {
        mutated = true;
        return;
      }
    }
    if (ts.isDeleteExpression(node)) {
      const expr = node.expression;
      if ((ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) &&
          ts.isIdentifier(expr.expression) && aliases.has(expr.expression.text)) {
        mutated = true;
        return;
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const recv = node.expression.expression;
      if (COLLECTION_MUTATORS.has(method) && ts.isIdentifier(recv) && aliases.has(recv.text)) {
        mutated = true;
        return;
      }
      if (ts.isIdentifier(recv) && recv.text === 'Object' && method === 'assign' &&
          node.arguments.length > 0 && ts.isIdentifier(node.arguments[0]) && aliases.has(node.arguments[0].text)) {
        mutated = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return mutated;
}

function resolveContainerOrObjectKind(ts, decl) {
  const init = decl.initializer;
  if (!init) return undefined;
  if (ts.isArrayLiteralExpression(init) || ts.isObjectLiteralExpression(init)) return 'container';
  if (ts.isNewExpression(init) && ts.isIdentifier(init.expression)) {
    const ctorName = init.expression.text;
    if (COLLECTION_CTORS.has(ctorName)) return 'container';
    return `instance:${ctorName}`;
  }
  return undefined;
}

/**
 * AST audit of module-level mutable state across entry/src/main/ets without whitelists.
 * Catches direct top-level let/var writes, aliased container mutations, and stateful
 * module-level class singletons while preserving immutable lookup sets/value classes.
 */
export function auditModuleMutableState(repoRoot, limits) {
  const resolvedRoot = resolve(repoRoot);
  const etsRoot = join(resolvedRoot, 'entry/src/main/ets');
  const { ts, parse } = createHarmonyEtsParser({ cwd: resolvedRoot });
  const files = walkSourceFiles(etsRoot);
  const trees = new Map();
  for (const full of files) {
    const rel = relative(etsRoot, full).replace(/\\/g, '/');
    trees.set(rel, parse(`entry/src/main/ets/${rel}`, readFileSync(full, 'utf8')));
  }

  const classMutability = new Map();
  for (const [rel, tree] of trees) {
    for (const stmt of tree.statements) {
      if (ts.isClassDeclaration(stmt) && stmt.name) {
        classMutability.set(`${rel}#${stmt.name.text}`, analyzeClassMutability(ts, stmt));
      }
    }
  }

  const findings = [];
  const byFile = {};
  for (const [rel, tree] of trees) {
    const imports = new Map();
    for (const stmt of tree.statements) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const target = resolveRelativeTarget(etsRoot, rel, stmt.moduleSpecifier.text, trees);
      const named = stmt.importClause?.namedBindings;
      if (target && named && ts.isNamedImports(named)) {
        for (const el of named.elements) {
          imports.set(el.name.text, `${target}#${(el.propertyName ?? el.name).text}`);
        }
      }
    }

    for (const stmt of tree.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      const isDeclare = stmt.modifiers?.some(mod => mod.kind === ts.SyntaxKind.DeclareKeyword);
      if (isDeclare) continue;
      const dl = stmt.declarationList;
      const isLet = (dl.flags & ts.NodeFlags.Let) !== 0;
      const isConst = (dl.flags & ts.NodeFlags.Const) !== 0;
      const kind = isLet ? 'let' : isConst ? 'const' : 'var';

      for (const decl of dl.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const name = decl.name.text;
        const line = tree.getLineAndCharacterOfPosition(decl.getStart()).line + 1;

        if (kind === 'let' || kind === 'var') {
          if (isTopLevelMutated(ts, tree, decl, name)) {
            findings.push({ file: rel, line, name, kind, reason: 'mutated-binding' });
            byFile[rel] = (byFile[rel] ?? 0) + 1;
          }
          continue;
        }

        if (hasExplicitImmutableAnnotation(ts, decl)) continue;

        const shape = resolveContainerOrObjectKind(ts, decl);
        if (shape === 'container') {
          if (isTopLevelMutated(ts, tree, decl, name)) {
            findings.push({ file: rel, line, name, kind, reason: 'mutated-container-or-alias' });
            byFile[rel] = (byFile[rel] ?? 0) + 1;
          }
        } else if (shape?.startsWith('instance:')) {
          const clsName = shape.slice('instance:'.length);
          const classKey = imports.get(clsName) ?? `${rel}#${clsName}`;
          if (classMutability.get(classKey) === true || isTopLevelMutated(ts, tree, decl, name)) {
            findings.push({ file: rel, line, name, kind, reason: `stateful-singleton(${classKey})` });
            byFile[rel] = (byFile[rel] ?? 0) + 1;
          }
        }
      }
    }
  }

  return {
    total: findings.length,
    fileCount: Object.keys(byFile).length,
    byFile,
    findings,
    violations: limits === undefined ? [] : Object.entries(byFile).flatMap(([file, count]) => {
      const limit = limits[file] ?? 0;
      return Number.isSafeInteger(limit) && count <= limit ? [] : [{ file, count, limit }];
    }),
  };
}
