import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READER_CHAPTER_STEP_CONTROL_SIZE,
  READER_SHELF_LIST_MORE_CONTROL_SIZE,
  READER_SHELF_SECTION_CONTROL_SIZE,
  READER_SHELF_SEGMENT_SELECTION_HEIGHT,
  readerExpandedVerticalTouchBounds,
  readerScaledControlHeight,
  resolveAdjacentIconSegmentHitConstraints,
  resolveReaderIconResponseRegion,
  resolveSourceControlHeight,
  shouldStackRulesBundleActions,
  SOURCE_FILTER_CHIP_HEIGHT,
  SOURCE_FORM_INPUT_HEIGHT,
  SOURCE_SEARCH_FIELD_HEIGHT,
  SOURCE_SEGMENT_CHIP_HEIGHT,
  SOURCE_SELECTED_TAG_HEIGHT,
} from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import {
  BOOKSHELF_LIST_CARD_PADDING,
  BOOKSHELF_LIST_MORE_CARRIER_SIZE,
  BOOKSHELF_LIST_MORE_TITLE_RESERVE,
  BOOKSHELF_LIST_TITLE_MORE_GAP,
  BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT,
  BOOKSHELF_VIEW_SEGMENT_GAP,
  BOOKSHELF_VIEW_SEGMENT_PADDING,
  BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE,
  BOOKSHELF_VIEW_SEGMENT_WIDTH,
  resolveBookshelfListMoreCarrierX,
  resolveBookshelfListMoreHitLimits,
  resolveBookshelfProjectionMetrics,
} from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfProjectionGeometry.ts';
import { readerControlBookmarkPillHitBounds } from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { readerColorWithAlpha } from '../../entry/src/main/ets/ui/foundation/ReaderColorArgb.ts';
import {
  evaluateLayoutInvariants,
  projectLayoutInvariantHitTarget,
  type LayoutInvariantNode,
  type LayoutInvariantSample,
} from '../../entry/src/main/ets/ui/layout/LayoutInvariantEvaluator.ts';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ETS_ROOT = path.join(REPO_ROOT, 'entry/src/main/ets');

test('compact visual height and expanded vertical touch bounds decouple without inflating resting geometry', () => {
  assert.equal(readerScaledControlHeight(22, 16, 1), 22);
  assert.equal(readerScaledControlHeight(24, 16, 1), 24);
  assert.equal(readerScaledControlHeight(28, 16.5, 1), 28);
  assert.equal(readerScaledControlHeight(30, 18, 1), 30);
  assert.equal(readerScaledControlHeight(32, 18, 1), 32);
  assert.equal(readerScaledControlHeight(38, 20, 1), 38);

  const bounds24 = readerExpandedVerticalTouchBounds(24);
  assert.equal(bounds24.y, -10);
  assert.equal(bounds24.height, 44);

  const bounds32 = readerExpandedVerticalTouchBounds(32);
  assert.equal(bounds32.y, -6);
  assert.equal(bounds32.height, 44);
});

test('LayoutInvariantEvaluator R5 admits a 32x32vp source-switch-close disc with projected 44vp hitTargetVp', () => {
  const painted = { x: 318, y: 156, width: 32, height: 32 };
  const projected = projectLayoutInvariantHitTarget(painted, 44);
  assert.deepEqual(projected, { x: 312, y: 150, width: 44, height: 44 });

  const closeNode: LayoutInvariantNode = {
    tag: { role: 'key-control', id: 'source-switch-close', modalControl: true, hitTargetVp: 44 },
    bounds: painted,
    hitTarget: projected,
    opacity: 1,
    enabled: true,
  };
  const drawerNode: LayoutInvariantNode = {
    tag: { role: 'modal-overlay', id: 'source-switch', active: true, expectsModalControl: true },
    opacity: 1,
  };
  const sample: LayoutInvariantSample = {
    safeTopVp: 24,
    fontScale: 1,
    nodes: [drawerNode, closeNode],
    scanComplete: true,
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    modalOpen: true,
    recoveryPending: false,
    checkRecovery: false,
  };
  const ok = evaluateLayoutInvariants(sample);
  assert.deepEqual(ok.violations, []);
  assert.deepEqual(ok.missing, []);
  assert.ok(ok.observedRules.includes('R5'));

  const missingHit = evaluateLayoutInvariants({
    ...sample,
    nodes: [drawerNode, { ...closeNode, hitTarget: undefined }],
  });
  assert.deepEqual(missingHit.violations.map(v => [v.rule, v.nodeId]), [['R5', 'source-switch-close']]);
});

test('readerColorWithAlpha derives 12% status disc tint and unified source control heights scale predictably', () => {
  assert.equal(readerColorWithAlpha('#FF247551', 0.12), '#1F247551');
  assert.equal(readerColorWithAlpha('#FF7BB094', 0.12), '#1F7BB094');
  assert.equal(readerColorWithAlpha('#FFC24136', 0), '#00C24136');
  assert.equal(readerColorWithAlpha('#FFC24136', 1), '#FFC24136');

  assert.equal(SOURCE_FILTER_CHIP_HEIGHT, 30);
  assert.equal(SOURCE_SELECTED_TAG_HEIGHT, 28);
  assert.equal(SOURCE_SEARCH_FIELD_HEIGHT, 40);
  assert.equal(SOURCE_FORM_INPUT_HEIGHT, 44);
  assert.equal(SOURCE_SEGMENT_CHIP_HEIGHT, 28);

  assert.equal(resolveSourceControlHeight('filterChip', 1), 30);
  assert.equal(resolveSourceControlHeight('selectedTag', 1), 28);
  assert.equal(resolveSourceControlHeight('searchField', 1), 40);
  assert.equal(resolveSourceControlHeight('formInput', 1), 44);
  assert.equal(resolveSourceControlHeight('segmentChip', 1), 28);

  assert.equal(resolveSourceControlHeight('filterChip', 1.5), 38);
  assert.equal(resolveSourceControlHeight('searchField', 1.5), 49);
  assert.equal(resolveSourceControlHeight('formInput', 1.5), 54);

  const checkBounds = readerExpandedVerticalTouchBounds(28);
  assert.equal(checkBounds.y, -8);
  assert.equal(checkBounds.height, 44);
});

test('shouldStackRulesBundleActions keeps equal-width row on standard phone and stacks on large font or narrow width', () => {
  assert.equal(shouldStackRulesBundleActions(365.7, 1.0), false);
  assert.equal(shouldStackRulesBundleActions(365.7, 1.4), false);
  assert.equal(shouldStackRulesBundleActions(365.7, 1.6), true);
  assert.equal(shouldStackRulesBundleActions(280, 1.3), true);
  assert.equal(shouldStackRulesBundleActions(0, 1.0), false);
  assert.equal(shouldStackRulesBundleActions(0, 1.6), true);
});

function horizontalOverlap(aStart: number, aWidth: number, bStart: number, bWidth: number): number {
  return Math.max(0, Math.min(aStart + aWidth, bStart + bWidth) - Math.max(aStart, bStart));
}

function verticalOverlap(aStart: number, aHeight: number, bStart: number, bHeight: number): number {
  return Math.max(0, Math.min(aStart + aHeight, bStart + bHeight) - Math.max(aStart, bStart));
}

test('bookshelf cover/list segment buttons allocate >=44x44vp non-overlapping hit regions inside >=88vp parent with filter clearance', () => {
  const boxSize = READER_SHELF_SECTION_CONTROL_SIZE; // 34vp preserved visual icon box
  assert.equal(boxSize, 34);
  assert.equal(READER_SHELF_SEGMENT_SELECTION_HEIGHT, 28);

  const segmentPadding = BOOKSHELF_VIEW_SEGMENT_PADDING;
  const segmentGap = BOOKSHELF_VIEW_SEGMENT_GAP;
  const sectionGap = 6;
  const pillWidth = BOOKSHELF_VIEW_SEGMENT_WIDTH;
  assert.ok(pillWidth >= 88, `segment parent width must be >= 88vp, got ${pillWidth}`);
  assert.ok(BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT >= 44,
    `segment parent height must be >= 44vp, got ${BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT}`);
  assert.ok(BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE >= 44);

  const filterRegion = resolveReaderIconResponseRegion(READER_SHELF_SECTION_CONTROL_SIZE);
  assert.ok(filterRegion.width >= 44 && filterRegion.height >= 44,
    `filter hit box must be >= 44x44vp, got ${filterRegion.width}x${filterRegion.height}`);

  const coverLimits = resolveAdjacentIconSegmentHitConstraints(2, 0, segmentPadding, segmentGap, 0, sectionGap);
  const listLimits = resolveAdjacentIconSegmentHitConstraints(2, 1, segmentPadding, segmentGap, 0, sectionGap);

  const coverRegion = resolveReaderIconResponseRegion(boxSize, {
    leadingOverhang: coverLimits.leadingOverhang,
    trailingOverhang: coverLimits.trailingOverhang,
  });
  const listRegion = resolveReaderIconResponseRegion(boxSize, {
    leadingOverhang: listLimits.leadingOverhang,
    trailingOverhang: listLimits.trailingOverhang,
  });

  const coverStart = segmentPadding + coverRegion.x;
  const listStart = segmentPadding + boxSize + segmentGap + listRegion.x;
  const filterCarrierOffset = (BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE - boxSize) / 2;
  const filterStart = pillWidth + sectionGap + filterCarrierOffset + filterRegion.x;

  const overlapCoverList = horizontalOverlap(coverStart, coverRegion.width, listStart, listRegion.width);
  const overlapListFilter = horizontalOverlap(listStart, listRegion.width, filterStart, filterRegion.width);

  assert.equal(overlapCoverList, 0);
  assert.equal(overlapListFilter, 0);
  assert.ok(coverRegion.width >= 44 && coverRegion.height >= 44,
    `cover hit box must be >= 44x44vp, got ${coverRegion.width}x${coverRegion.height}`);
  assert.ok(listRegion.width >= 44 && listRegion.height >= 44,
    `list hit box must be >= 44x44vp, got ${listRegion.width}x${listRegion.height}`);
  assert.ok(coverStart >= 0 && coverStart + coverRegion.width <= pillWidth / 2);
  assert.ok(listStart >= pillWidth / 2 && listStart + listRegion.width <= pillWidth);
});

test('bookshelf list-more button allocates >=44x44vp hit target clear of book title and card outer edges while chapter-step buttons keep zero competition', () => {
  const moreBoxSize = READER_SHELF_LIST_MORE_CONTROL_SIZE;
  assert.equal(moreBoxSize, 18);
  assert.ok(BOOKSHELF_LIST_MORE_CARRIER_SIZE >= 44,
    `shelf-list-more carrier must be >= 44vp, got ${BOOKSHELF_LIST_MORE_CARRIER_SIZE}`);

  const moreLimits = resolveBookshelfListMoreHitLimits();
  const moreRegion = resolveReaderIconResponseRegion(moreBoxSize, moreLimits);
  assert.ok(moreRegion.width >= 44 && moreRegion.height >= 44,
    `shelf-list-more hit box must be >= 44x44vp, got ${moreRegion.width}x${moreRegion.height}`);

  for (const [width, expanded] of [[328, false], [360, false], [800, true]] as const) {
    const metrics = resolveBookshelfProjectionMetrics(width, expanded, 1);
    const carrierX = resolveBookshelfListMoreCarrierX(metrics.listCardWidth);
    const titleEnd = metrics.listDetailsX + metrics.listDetailsWidth - BOOKSHELF_LIST_MORE_TITLE_RESERVE - BOOKSHELF_LIST_TITLE_MORE_GAP;
    assert.equal(titleEnd, carrierX - BOOKSHELF_LIST_TITLE_MORE_GAP);

    const iconOffset = (BOOKSHELF_LIST_MORE_CARRIER_SIZE - moreBoxSize) / 2;
    const iconLeftInCard = carrierX + iconOffset;
    const iconTopInCard = iconOffset;
    const hitLeftInCard = iconLeftInCard + moreRegion.x;
    const hitTopInCard = iconTopInCard + moreRegion.y;

    assert.equal(horizontalOverlap(metrics.listDetailsX, titleEnd - metrics.listDetailsX, hitLeftInCard, moreRegion.width), 0,
      'shelf-list-more hit box must not overlap book title');
    assert.ok(hitLeftInCard >= titleEnd + BOOKSHELF_LIST_TITLE_MORE_GAP,
      `shelf-list-more hitLeft=${hitLeftInCard} must keep >=${BOOKSHELF_LIST_TITLE_MORE_GAP}vp gap from titleEnd=${titleEnd}`);
    assert.ok(hitLeftInCard >= 0 && hitLeftInCard + moreRegion.width <= metrics.listCardWidth,
      'shelf-list-more hit box must fit within list card horizontal bounds');
    assert.ok(hitTopInCard >= 0 && hitTopInCard + moreRegion.height <= metrics.listRowHeight,
      'shelf-list-more hit box must fit within list card vertical bounds');
  }

  // Reader previous/next chapter buttons (34vp) in ReaderControlChapterProgressCard.
  const stepBoxSize = READER_CHAPTER_STEP_CONTROL_SIZE;
  assert.equal(stepBoxSize, 34);
  const titleLaneHeight = 36;
  const cardPadding = 11;
  const titleGap = 8;
  const stepRegion = resolveReaderIconResponseRegion(stepBoxSize, {
    verticalTargetLimit: titleLaneHeight,
  });
  assert.deepEqual(stepRegion, { x: -5, y: -1, width: 44, height: 36 });
  assert.ok(-stepRegion.x <= cardPadding, 'chapter-step leading overhang fits inside 11vp card padding');
  assert.ok(stepRegion.x + stepRegion.width - stepBoxSize < titleGap,
    'chapter-step trailing overhang stays clear of chapter title');

  // Vertical isolation against the bookmark pill lane directly below titleLaneHeight.
  const bookmarkLaneHeight = 34;
  const bookmarkHeight = 28;
  const pillBounds = readerControlBookmarkPillHitBounds(bookmarkHeight, bookmarkLaneHeight);
  const stepTopInCard = (titleLaneHeight - stepBoxSize) / 2 + stepRegion.y;
  const pillTopInCard = titleLaneHeight + (bookmarkLaneHeight - bookmarkHeight) / 2 + pillBounds.y;
  assert.equal(verticalOverlap(stepTopInCard, stepRegion.height, pillTopInCard, pillBounds.height), 0);
});

function createAstHarness(t: { skip: (message?: string) => void }) {
  const etsLoader = resolveHarmonyTool('etsLoader', { cwd: REPO_ROOT, required: false });
  if (etsLoader === undefined && isHermeticHarmonyT0Ci({
    repoRoot: REPO_ROOT,
    explicitKeys: [...SDK_KEYS, 'READER_ETS_LOADER_ROOT', 'READER_DEVECO_HOME', 'DEVECO_HOME'],
  })) {
    t.skip('NOT_RUN: Harmony SDK etsLoader unavailable in hermetic CI T0');
    return undefined;
  }
  const { ts, parse } = createHarmonyEtsParser({ cwd: REPO_ROOT });
  const findFirstNode = (root: unknown, predicate: (node: any) => boolean): any => {
    let match: any;
    const visit = (node: any): void => {
      if (match !== undefined || !node || typeof node !== 'object') return;
      if (predicate(node)) {
        match = node;
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
    return match;
  };
  const collectChainCalls = (outerCall: any): Map<string, any[]> => {
    const calls = new Map<string, any[]>();
    let curr: any = outerCall;
    while (curr && ts.isCallExpression(curr) && ts.isPropertyAccessExpression(curr.expression)) {
      const name = curr.expression.name.text;
      if (!calls.has(name)) calls.set(name, curr.arguments);
      curr = curr.expression.expression;
    }
    return calls;
  };
  const rootTargetName = (outerCall: any): string | undefined => {
    let curr: any = outerCall;
    while (curr && ts.isCallExpression(curr) && ts.isPropertyAccessExpression(curr.expression)) {
      curr = curr.expression.expression;
    }
    if (curr && ts.isEtsComponentExpression?.(curr) && ts.isIdentifier(curr.expression)) {
      return curr.expression.text;
    }
    if (curr && ts.isCallExpression(curr) && ts.isIdentifier(curr.expression)) {
      return curr.expression.text;
    }
    return undefined;
  };
  const outermostChainCalls = (root: unknown, targetName: string): any[] => {
    const chains: any[] = [];
    const visited = new Set<any>();
    const visit = (node: any): void => {
      if (!node || typeof node !== 'object') return;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && !visited.has(node)) {
        if (rootTargetName(node) === targetName) {
          chains.push(node);
          let curr: any = node;
          while (curr && ts.isCallExpression(curr) && ts.isPropertyAccessExpression(curr.expression)) {
            visited.add(curr);
            curr = curr.expression.expression;
          }
          ts.forEachChild(curr, visit);
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
    return chains;
  };
  return { ts, parse, findFirstNode, collectChainCalls, outermostChainCalls };
}

test('SDK AST contract enforces BookshelfScene 44vp immediate carriers for mode segment, filter, and shelf-list-more', (t) => {
  const ast = createAstHarness(t);
  if (!ast) return;
  const { ts, parse, findFirstNode, outermostChainCalls, collectChainCalls } = ast;

  const shelfPath = path.join(ETS_ROOT, 'features/bookshelf/ui/BookshelfScene.ets');
  const shelfTree = parse(shelfPath, fs.readFileSync(shelfPath, 'utf8'));

  // 1. toolbarSegments: outer Stack is BOOKSHELF_VIEW_SEGMENT_WIDTH x BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT;
  // immediate Row wrapping shelf-view-segment buttons has height('100%') (44vp), while backdrop/thumb retain 34/28vp.
  const toolbarMethod = findFirstNode(shelfTree, (n) =>
    ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'toolbarSegments');
  assert.ok(toolbarMethod, 'BookshelfScene.ets must define toolbarSegments');
  const stackChains = outermostChainCalls(toolbarMethod, 'Stack');
  const outerSegmentStack = stackChains[0];
  assert.ok(outerSegmentStack, 'toolbarSegments must have outer Stack carrier');
  const outerSegmentMods = collectChainCalls(outerSegmentStack);
  assert.equal(outerSegmentMods.get('width')?.[0]?.getText(shelfTree).trim(), 'BOOKSHELF_VIEW_SEGMENT_WIDTH');
  assert.equal(outerSegmentMods.get('height')?.[0]?.getText(shelfTree).trim(), 'BOOKSHELF_VIEW_SEGMENT_CARRIER_HEIGHT');

  const segmentRows = outermostChainCalls(toolbarMethod, 'Row');
  const buttonRow = segmentRows.find((r) => r.getText(shelfTree).includes("'shelf-view-segment'"));
  assert.ok(buttonRow, 'toolbarSegments must contain Row holding shelf-view-segment buttons');
  const buttonRowMods = collectChainCalls(buttonRow);
  assert.equal(buttonRowMods.get('height')?.[0]?.getText(shelfTree).trim(), "'100%'",
    'immediate Row wrapping shelf-view-segment buttons must pay 100% (44vp) height');

  const thumbRow = segmentRows.find((r) => {
    const mods = collectChainCalls(r);
    return mods.get('width')?.[0]?.getText(shelfTree).trim() === 'READER_SHELF_SECTION_CONTROL_SIZE' &&
      mods.get('height')?.[0]?.getText(shelfTree).trim() === 'READER_SHELF_SEGMENT_SELECTION_HEIGHT';
  });
  assert.ok(thumbRow, 'toolbarSegments must preserve 34x28vp visual selection thumb');

  // 2. filter button: immediate Stack carrier is BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE x BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE (44x44vp)
  const shelfContentMethod = findFirstNode(shelfTree, (n) =>
    ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'shelfContent');
  assert.ok(shelfContentMethod, 'BookshelfScene.ets must define shelfContent');
  const filterStack = outermostChainCalls(shelfContentMethod, 'Stack').find((s) =>
    s.getText(shelfTree).includes("'reader-bookshelf-filter-toggle'"));
  assert.ok(filterStack, 'shelfContent must contain Stack holding reader-bookshelf-filter-toggle');
  const filterStackMods = collectChainCalls(filterStack);
  assert.equal(filterStackMods.get('width')?.[0]?.getText(shelfTree).trim(), 'BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE');
  assert.equal(filterStackMods.get('height')?.[0]?.getText(shelfTree).trim(), 'BOOKSHELF_VIEW_SEGMENT_TARGET_SIZE');
  assert.equal(outermostChainCalls(filterStack, 'Stack').length, 1,
    'filter ReaderIconButton must not be wrapped in an inner 34x34 Stack');

  // 3. listMoreControl: independent Stack carrier is BOOKSHELF_LIST_MORE_CARRIER_SIZE x BOOKSHELF_LIST_MORE_CARRIER_SIZE (44x44vp)
  const moreControlMethod = findFirstNode(shelfTree, (n) =>
    ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'listMoreControl');
  assert.ok(moreControlMethod, 'BookshelfScene.ets must define listMoreControl');
  const moreStack = outermostChainCalls(moreControlMethod, 'Stack')[0];
  assert.ok(moreStack, 'listMoreControl must contain Stack carrier');
  const moreStackMods = collectChainCalls(moreStack);
  assert.equal(moreStackMods.get('width')?.[0]?.getText(shelfTree).trim(), 'BOOKSHELF_LIST_MORE_CARRIER_SIZE');
  assert.equal(moreStackMods.get('height')?.[0]?.getText(shelfTree).trim(), 'BOOKSHELF_LIST_MORE_CARRIER_SIZE');
});

test('SDK AST contract enforces finite half-height borderRadius on SourceJourneySurface filter type-segment and group-search Rows', (t) => {
  const ast = createAstHarness(t);
  if (!ast) return;
  const { parse, outermostChainCalls, collectChainCalls } = ast;

  const sourcePath = path.join(ETS_ROOT, 'features/source/ui/SourceJourneySurface.ets');
  const sourceTree = parse(sourcePath, fs.readFileSync(sourcePath, 'utf8'));
  const allRows = outermostChainCalls(sourceTree, 'Row');

  const typeSegmentRow = allRows.find((r) => r.getText(sourceTree).includes('type:${idx}:${this.typeIndex}'));
  assert.ok(typeSegmentRow, 'SourceJourneySurface.ets must contain filter type segment Row');
  const typeRadiusExpr = collectChainCalls(typeSegmentRow).get('borderRadius')?.[0]?.getText(sourceTree).trim();
  assert.notEqual(typeRadiusExpr, '999', 'filter type segment Row must not pass borderRadius(999)');
  assert.equal(typeRadiusExpr, "(resolveSourceControlHeight('segmentChip', this.fontScale) + 8) / 2");

  const groupSearchRow = allRows.find((r) => r.getText(sourceTree).includes("'reader-source-group-search'"));
  assert.ok(groupSearchRow, 'SourceJourneySurface.ets must contain group search Row');
  const searchRadiusExpr = collectChainCalls(groupSearchRow).get('borderRadius')?.[0]?.getText(sourceTree).trim();
  assert.notEqual(searchRadiusExpr, '999', 'filter group search Row must not pass borderRadius(999)');
  assert.equal(searchRadiusExpr, "resolveSourceControlHeight('searchField', this.fontScale) / 2");
});

test('SDK AST contract keeps BookshelfMultiSelectPage selection and exit on their icon controls', (t) => {
  const ast = createAstHarness(t);
  if (!ast) return;
  const { ts, parse, findFirstNode } = ast;
  const tree = (relativePath: string) => {
    const file = path.join(ETS_ROOT, relativePath);
    return parse(file, fs.readFileSync(file, 'utf8'));
  };
  const method = (scope: any, name: string) => findFirstNode(scope, (node) =>
    ts.isMethodDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name);
  const property = (scope: any, name: string) => findFirstNode(scope, (node) =>
    ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === name)?.initializer;
  const call = (scope: any, name: string) => findFirstNode(scope, (node) =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    ts.isIdentifier(node.expression) && node.expression.text === name);

  const shelf = tree('features/bookshelf/ui/BookshelfSecondary.ets');
  const header = call(method(shelf, 'selectionHeader'), 'PageBackBar').arguments[0];
  assert.equal(property(header, 'backSymbol')?.getText(), "'close'");
  assert.equal(property(header, 'backFocusId')?.getText(), "'reader-bookshelf-multiselect-cancel'");
  const selection = property(header, 'secondaryActions');
  assert.ok(selection && ts.isCallExpression(selection) && ts.isPropertyAccessExpression(selection.expression));
  const classic = call(method(shelf, 'selectionTrailing'), 'ReaderSecondaryActionGroup').arguments[0];
  assert.equal(property(classic, 'actions')?.getText(), selection.getText());
  const actions = method(shelf, selection.expression.name.text)?.body.statements[0]?.expression;
  assert.ok(actions && ts.isArrayLiteralExpression(actions));
  assert.equal(actions.elements.length, 1);
  assert.equal(property(actions.elements[0], 'id')?.getText(), "'reader-bookshelf-multiselect-select-all'");
  assert.ok(call(property(actions.elements[0], 'symbol'), 'readerUiSymbol'), 'select-all must use a symbol');

  const pageBackBar = tree('ui/chrome/PageBackBar.ets');
  const nativeBack = call(method(pageBackBar, 'secondaryLeadingAction'), 'readerSecondaryBackAction');
  assert.equal(property(nativeBack.arguments[3], 'symbol')?.getText(), 'this.backSymbol');
  const classicBack = method(pageBackBar, 'backButton');
  assert.equal(property(call(classicBack, 'ReaderSymbolIcon').arguments[0], 'symbol')?.getText(),
    'readerUiSymbol(this.backSymbol)');
  const press = findFirstNode(classicBack, (node) => ts.isNewExpression(node) &&
    node.expression.getText() === 'ReaderPressFeedback');
  assert.equal(press?.arguments[0].getText(), 'Color.Transparent');

  const secondaryChrome = tree('ui/chrome/ReaderSecondaryChrome.ets');
  const iconBranch = findFirstNode(secondaryChrome, (node) => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.action.symbol !== undefined' && node.elseStatement !== undefined);
  assert.ok(call(iconBranch?.thenStatement, 'ReaderFloatingGlassButton'));
  assert.equal(iconBranch.elseStatement.expression.getText(), 'this.action.borderless');
});
