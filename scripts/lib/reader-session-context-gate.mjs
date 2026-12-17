import assert from 'node:assert/strict';

function descendants(root, matches, ts) {
  const result = [];
  function visit(node) {
    if (matches(node)) result.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return result;
}

function isInsideTypeContext(ts, node) {
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (ts.isTypeNode(current) || ts.isInterfaceDeclaration(current) || ts.isTypeAliasDeclaration(current) ||
      ts.isTypeParameterDeclaration(current) || ts.isImportDeclaration(current) || ts.isExportDeclaration(current) ||
      ts.isImportSpecifier(current) || ts.isExportSpecifier(current) || ts.isImportClause(current) ||
      ts.isNamespaceImport(current) || ts.isEnumDeclaration(current) || ts.isModuleDeclaration(current)) {
      return true;
    }
  }
  return false;
}

function isDeclarationName(ts, node) {
  const parent = node.parent;
  if (parent === undefined || parent.name !== node) return false;
  return ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) ||
    ts.isFunctionExpression(parent) || ts.isClassDeclaration(parent) || ts.isClassExpression(parent) ||
    ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent) ||
    ts.isPropertySignature(parent) || ts.isMethodSignature(parent) || ts.isInterfaceDeclaration(parent) ||
    ts.isTypeAliasDeclaration(parent) || ts.isEnumDeclaration(parent) || ts.isModuleDeclaration(parent) ||
    ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent) ||
    ts.isPropertyAccessExpression(parent) || (typeof ts.isPropertyAccessChain === 'function' && ts.isPropertyAccessChain(parent));
}

function isRuntimeExpression(ts, node) {
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node) &&
    !ts.isCallExpression(node) && !ts.isNewExpression(node)) return false;
  if (isInsideTypeContext(ts, node)) return false;
  if (ts.isIdentifier(node) && isDeclarationName(ts, node)) return false;
  return true;
}

// A readonly/method member declared by a narrow view may share a name with a
// session capability. It is accepted only when it is declared on the explicit
// scene view or on an external narrow view (never on the session contract or
// on an unrelated local route-like type), and only when it is reached directly
// rather than through a session holder.
function createCapabilityChecker(ts, checker, session, fullRoute, fullShared, sourceFile, callbacks, actors, view) {
  const routeMembers = new Set(fullRoute.getProperties().map(property => property.name));
  const sharedMembers = new Set(fullShared.getProperties().map(property => property.name));
  const allowedRoute = new Set(callbacks);
  const allowedActors = new Set(actors);
  const forbidden = new Set([
    ...[...routeMembers].filter(name => !allowedRoute.has(name)).map(name => 'route.' + name),
    ...[...sharedMembers].filter(name => !allowedActors.has(name)).map(name => 'shared.' + name),
  ]);
  const contractFile = fullRoute.symbol?.declarations?.[0]?.getSourceFile() ??
    fullShared.symbol?.declarations?.[0]?.getSourceFile() ??
    session.symbol?.declarations?.[0]?.getSourceFile();

  function isNarrowViewMember(propertyName, declaration, fromSession, acceptsSession, type) {
    if (fromSession || acceptsSession || declaration === undefined) return false;
    if (checker.isTypeAssignableTo(type, fullRoute) || checker.isTypeAssignableTo(type, fullShared)) return false;
    if ((ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Readonly) === 0 &&
      !ts.isMethodSignature(declaration)) return false;
    return view !== undefined && view.getProperty(propertyName)?.valueDeclaration === declaration;
  }

  function isWalkableDataProperty(declaration) {
    if (declaration === undefined || declaration.getSourceFile().isDeclarationFile) return false;
    if ((ts.getCombinedModifierFlags(declaration) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !== 0) {
      return false;
    }
    if (ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration)) return false;
    return ts.isPropertyDeclaration(declaration) || ts.isPropertySignature(declaration);
  }

  function capabilityLeaks(type, location, seen, fromSession = false) {
    if (type === undefined) return [];
    let visited = seen.get(type);
    if (!visited) {
      visited = new Set();
      seen.set(type, visited);
    }
    if (visited.has(fromSession)) return [];
    visited.add(fromSession);
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) !== 0) return [];
    if (type.isUnion() || type.isIntersection()) {
      const leaks = new Set();
      for (const part of type.types) {
        for (const leak of capabilityLeaks(part, location, seen, fromSession)) leaks.add(leak);
      }
      return [...leaks];
    }
    const acceptsSession = checker.isTypeAssignableTo(session, type);
    const leaks = new Set();
    // Cross-file aliases can wrap the full route in callable or container types
    // (`() => ReadingSessionRoute`, `ReadingSessionRoute[]`, generic arguments)
    // whose surface has no own properties, so expand signatures, index infos and
    // type arguments before deciding that nothing leaked.
    for (const signature of [...type.getCallSignatures(), ...type.getConstructSignatures()]) {
      for (const leak of capabilityLeaks(signature.getReturnType(), location, seen, fromSession)) leaks.add(leak);
      for (const parameter of signature.getParameters()) {
        const parameterType = checker.getTypeOfSymbolAtLocation(parameter, parameter.valueDeclaration ?? location);
        for (const leak of capabilityLeaks(parameterType, location, seen, fromSession)) leaks.add(leak);
      }
    }
    for (const info of checker.getIndexInfosOfType(type)) {
      for (const leak of capabilityLeaks(info.type, location, seen, fromSession)) leaks.add(leak);
    }
    if ((type.objectFlags & ts.ObjectFlags.Reference) !== 0 && type.target !== type) {
      for (const argument of checker.getTypeArguments(type)) {
        for (const leak of capabilityLeaks(argument, location, seen, fromSession)) leaks.add(leak);
      }
    }
    if (type.aliasTypeArguments !== undefined) {
      for (const argument of type.aliasTypeArguments) {
        for (const leak of capabilityLeaks(argument, location, seen, fromSession)) leaks.add(leak);
      }
    }
    const acceptsFull = acceptsSession || checker.isTypeAssignableTo(fullRoute, type) ||
      checker.isTypeAssignableTo(fullShared, type);
    if (!acceptsFull) {
      // A holder that does not itself accept the session can still wrap it
      // (for example `{ readonly session: ReadingSessionResources }`), so keep
      // walking public data properties without treating private fields, methods,
      // or standard library declarations (such as `Array<T>`) as wrappers.
      if ((type.flags & ts.TypeFlags.Object) !== 0) {
        for (const property of type.getProperties()) {
          const declaration = property.valueDeclaration;
          if (!isWalkableDataProperty(declaration)) continue;
          const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration);
          for (const leak of capabilityLeaks(propertyType, location, seen, fromSession)) leaks.add(leak);
        }
      }
      return [...leaks];
    }
    for (const property of type.getProperties()) {
      const declaration = property.valueDeclaration;
      const allowedViewMember = isNarrowViewMember(property.name, declaration, fromSession, acceptsSession, type);
      if (!allowedViewMember && forbidden.has('route.' + property.name)) leaks.add('route.' + property.name);
      if (!allowedViewMember && forbidden.has('shared.' + property.name)) leaks.add('shared.' + property.name);
      const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration ?? location);
      for (const leak of capabilityLeaks(propertyType, location, seen, fromSession || acceptsSession)) leaks.add(leak);
    }
    return [...leaks];
  }

  return { capabilityLeaks, forbidden };
}

export function findWiderSessionCapabilities(ts, checker, session, fullRoute, fullShared, sourceFile, callbacks, actors,
  label, view) {
  const { capabilityLeaks } = createCapabilityChecker(ts, checker, session, fullRoute, fullShared, sourceFile, callbacks,
    actors, view);
  const results = [];
  const seenKeys = new Set();
  function record(kind, node, leaks) {
    if (leaks.length === 0) return;
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const key = `${kind}:${line}:${leaks.join(',')}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    results.push({ kind, leaks, line, text: node.getText(sourceFile).slice(0, 80), label });
  }
  for (const node of descendants(sourceFile, candidate => ts.isTypeNode(candidate), ts)) {
    const leaks = capabilityLeaks(checker.getTypeFromTypeNode(node), node, new Map());
    record('type', node, leaks);
  }
  // Explicit `any` written in source erases the session boundary. Type checker
  // types collapse unresolved imports and catch clauses to `any` under
  // noLib/noResolve, so detect the AnyKeyword syntax itself instead of inferred
  // types. Runtime assertions (`value as any`, `<any>value`) are reported as
  // runtime escapes; every other annotation, signature, alias and generic
  // argument is reported as a type escape.
  for (const node of descendants(sourceFile, candidate => candidate.kind === ts.SyntaxKind.AnyKeyword, ts)) {
    const parent = node.parent;
    const runtimeAssertion = parent !== undefined && parent.type === node &&
      (ts.isAsExpression(parent) || parent.kind === ts.SyntaxKind.TypeAssertionExpression) &&
      !isInsideTypeContext(ts, parent);
    record(runtimeAssertion ? 'runtime' : 'type', runtimeAssertion ? parent : node, ['any']);
  }
  function visit(node) {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ||
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isImportSpecifier(node) ||
      ts.isExportSpecifier(node) || ts.isImportClause(node) || ts.isNamespaceImport(node) ||
      ts.isTypeParameterDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) {
      return;
    }
    if (isRuntimeExpression(ts, node)) {
      const leaks = capabilityLeaks(checker.getTypeAtLocation(node), node, new Map());
      record('runtime', node, leaks);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return results;
}

export function formatWiderSessionCapability(result) {
  const prefix = result.kind === 'runtime' ? 'runtime reference ' : '';
  return `${result.label} line ${result.line}: ${prefix}${result.text} exposes wider session capability ` +
    `(${result.leaks.join(', ')})`;
}

export function assertNoWiderSessionTypes(ts, checker, session, fullRoute, fullShared, sourceFile, callbacks, actors,
  label, view) {
  const results = findWiderSessionCapabilities(ts, checker, session, fullRoute, fullShared, sourceFile, callbacks, actors,
    label, view);
  if (results.length > 0) {
    assert.fail(results.map(formatWiderSessionCapability).join('\n'));
  }
}
