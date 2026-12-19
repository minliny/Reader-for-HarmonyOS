import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CONTRACT_URL = new URL('../../tests/navigation-geometry/design-size-contract.json', import.meta.url);

export function loadDesignSizeContract() {
  return JSON.parse(readFileSync(fileURLToPath(CONTRACT_URL), 'utf8'));
}

function parseBounds(boundsText) {
  const nums = String(boundsText ?? '').match(/-?\d+/g);
  if (!nums || nums.length !== 4) return undefined;
  const [x1, y1, x2, y2] = nums.map(Number);
  return { x1, y1, x2, y2 };
}

function boundsInVp(bounds, density) {
  const frame = parseBounds(bounds);
  if (!frame) return undefined;
  return {
    x1: frame.x1 / density,
    y1: frame.y1 / density,
    x2: frame.x2 / density,
    y2: frame.y2 / density,
    width: (frame.x2 - frame.x1) / density,
    height: (frame.y2 - frame.y1) / density,
  };
}

function flattenNodes(root, density) {
  const list = [];
  const walk = (node, parent, ancestors) => {
    const attrs = node?.attributes ?? {};
    const item = {
      type: String(attrs.type ?? ''),
      id: String(attrs.id ?? ''),
      text: String(attrs.text ?? ''),
      description: String(attrs.description ?? attrs.accessibilityDescription ?? ''),
      accessibilityText: String(attrs.accessibilityText ?? ''),
      hitTestBehavior: String(attrs.hitTestBehavior ?? ''),
      visible: String(attrs.visible ?? ''),
      opacity: attrs.opacity !== undefined && attrs.opacity !== '' ? Number(attrs.opacity) : undefined,
      vp: boundsInVp(attrs.bounds, density),
      layoutVp: boundsInVp(attrs.origBounds ?? attrs.bounds, density),
      parent,
      ancestors,
      raw: node,
      children: [],
    };
    list.push(item);
    if (parent) parent.children.push(item);
    const nextAncestors = [...ancestors, item];
    for (const child of node?.children ?? []) {
      walk(child, item, nextAncestors);
    }
  };
  walk(root, undefined, []);
  return list;
}

function resolveDensity(root, explicitDensity, contract) {
  if (Number.isFinite(explicitDensity) && explicitDensity > 0) return explicitDensity;
  const rootBounds = parseBounds(root?.attributes?.bounds);
  if (rootBounds && rootBounds.x2 === 1280) return 3.5;
  return contract.defaultDensityPxPerVp ?? 3.5;
}

function nonSystemNodes(nodes) {
  return nodes.filter(node => !node.ancestors.some(a => a.id.startsWith('StatusBar') || a.id.startsWith('[Live]')));
}

function isInactiveSubtreeRoot(node) {
  if (node.visible === 'false' || node.opacity === 0) return true;
  if (node.hitTestBehavior !== 'HitTestMode.None') return false;
  return node.type === '__Common__' ||
    node.id.startsWith('reader-route-transition:') ||
    node.id === 'reader-control-motion-dock' ||
    node.id === 'reader-control-direct-sheet-host';
}

function activeNodes(nodes) {
  return nodes.filter(node =>
    !isInactiveSubtreeRoot(node) &&
    !node.ancestors.some(a => isInactiveSubtreeRoot(a)));
}

function subtreeHas(node, predicate) {
  if (predicate(node)) return true;
  return node.children.some(child => subtreeHas(child, predicate));
}

function findDescendants(node, predicate, out = []) {
  for (const child of node.children) {
    if (predicate(child)) out.push(child);
    findDescendants(child, predicate, out);
  }
  return out;
}

function isClippedAtBottom(node, viewportBottomVp) {
  return Boolean(node.vp && node.vp.y2 >= viewportBottomVp - 2 && node.vp.y1 > viewportBottomVp - 80);
}

function isScrollEdgeClipped(node) {
  if (!node?.vp) return false;
  const scrollAncestor = node.ancestors.slice().reverse().find(a => (a.type === 'List' || a.type === 'Scroll') && a.vp);
  if (!scrollAncestor) return false;
  return node.vp.y1 <= scrollAncestor.vp.y1 + 2 || node.vp.y2 >= scrollAncestor.vp.y2 - 2;
}

const FIXED_SHELF_CONTROLS = new Set([
  'reader-bookshelf-view-cover', 'reader-bookshelf-view-list', 'reader-bookshelf-filter-toggle',
]);

function fixedShelfControlHeight(node) {
  const { vp, layoutVp } = node;
  const list = node.ancestors.findLast(ancestor => ancestor.type === 'List');
  const viewport = list?.vp;
  // Read the laid-out height only when the native shelf viewport accounts for the visible clip.
  if (viewport && /^reader\.bookshelf\.viewport:\d+$/u.test(list.id) && layoutVp &&
      vp.height > 0 && vp.height < layoutVp.height &&
      vp.y1 === Math.max(layoutVp.y1, viewport.y1) && vp.y2 === Math.min(layoutVp.y2, viewport.y2)) {
    return layoutVp.height;
  }
  return vp.height;
}

function sourceFilterScrollWitness(nodes, viewport, batchFooterPassed) {
  const list = nodes.find(node => node.type === 'List' && node.id === 'reader-source-content');
  if (!validBounds(list?.vp)) return undefined;
  const firstItem = list.children.find(node => nodes.includes(node) && node.type === 'ListItem' && validBounds(node.vp));
  // The catalog's first list item is the filter. A clipped source row at the
  // viewport's top proves that the viewport has moved past it.
  const clippedFirstRow = firstItem?.layoutVp !== undefined && firstItem.vp.y1 === list.vp.y1 &&
    firstItem.layoutVp.y1 < list.vp.y1 && firstItem.layoutVp.y2 === firstItem.vp.y2;
  if (!clippedFirstRow) return undefined;
  if (subtreeHas(firstItem, node => node.id.startsWith('reader-toggle:source-back:'))) return 'catalog';
  if (!batchFooterPassed || !encloses(list.vp, firstItem.vp) ||
    !nodes.some(node => node.type === 'Button' && /^reader-source-batch-row:.+/u.test(node.id) &&
    node.ancestors.findLast(ancestor => ancestor.type === 'ListItem') === firstItem &&
    node.ancestors.findLast(ancestor => ancestor.type === 'List') === list &&
    sameBounds(node.vp, firstItem.vp) && sameBounds(node.layoutVp, firstItem.layoutVp))) return undefined;

  const cancel = nodes.find(node => node.type === 'Button' && node.id === 'reader-source-batch-cancel');
  const selectAll = nodes.find(node => node.type === 'Button' && node.id === 'reader-source-batch-all');
  const headerActionsPaired = sourceBatchActionsInTitleRow(cancel, selectAll, list, viewport) ||
    sourceBatchOverflowInHeader(nodes, cancel, list, viewport);
  return headerActionsPaired ? 'batch' : undefined;
}

export function detectDumpLayoutScreen(tree, explicitDensity) {
  const contract = loadDesignSizeContract();
  const density = resolveDensity(tree, explicitDensity, contract);
  const nodes = activeNodes(nonSystemNodes(flattenNodes(tree, density)));
  if (nodes.some(n => n.id === 'reader-control-motion-dock') &&
    !nodes.some(n => n.id === 'reader-control-full-content-surface')) return 'readerControlQuick';
  if (nodes.some(n => n.id === 'reader-reading-stage')) return 'reading';
  if (nodes.some(n => n.id === 'reader.bookshelf.viewport:0' || FIXED_SHELF_CONTROLS.has(n.id))) return 'bookshelf';
  if (nodes.some(n => n.id.startsWith('reader-settings-home-group:') || n.id === 'reader-settings-general')) return 'settingsHome';
  if (nodes.some(n => n.id === 'reader-source-filter-block' || n.id === 'reader-source-search' || n.id === 'reader-source-content')) return 'sourceManagement';
  if (nodes.some(n => n.id === 'reader-download:filter' || n.id.startsWith('reader-download:book-title:'))) return 'downloads';
  if (nodes.some(n => n.id === 'reader-detail-primary-action' || n.id.startsWith('reader-detail-preview-') || n.id.endsWith('"detail-source"]'))) return 'bookDetail';
  if (nodes.some(n => n.text === 'App 主题' || n.text === '减少动态效果')) return 'generalSettings';
  return 'unknown';
}

function selectRuleNodes(rule, nodes, windowWidthVp, viewportBottomVp) {
  const m = rule.match ?? {};
  if (m.id) return nodes.filter(n => n.id === m.id && n.vp);
  if (m.parentOfId) return nodes.filter(n => n.id === m.parentOfId && n.parent?.vp).map(n => n.parent);
  if (m.idPrefix) return nodes.filter(n => n.id.startsWith(m.idPrefix) && n.vp && !isClippedAtBottom(n, viewportBottomVp) && !isScrollEdgeClipped(n));
  if (m.idIn) return nodes.filter(n => m.idIn.includes(n.id) && n.vp);
  if (m.idSuffix) return nodes.filter(n => n.id.endsWith(m.idSuffix) && (!m.type || n.type === m.type) && n.vp);
  if (m.idSuffixIn) return nodes.filter(n => m.idSuffixIn.some(s => n.id.endsWith(s)) && n.vp);
  if (m.parentOfText) {
    return nodes
      .filter(n => n.text === m.parentOfText && (!m.ancestorIdPrefix || n.ancestors.some(a => a.id.startsWith(m.ancestorIdPrefix))))
      .map(n => {
        if (!m.type) return n.parent;
        return [...n.ancestors].reverse().find(a => a.type === m.type);
      })
      .filter(n => n?.vp && !isScrollEdgeClipped(n));
  }
  if (m.type) {
    return nodes.filter(n => n.type === m.type && n.vp && (m.minYVp === undefined || n.vp.y1 >= m.minYVp) && !isClippedAtBottom(n, viewportBottomVp) && !isScrollEdgeClipped(n));
  }
  if (m.ruleKind === 'settingsHomeBadge') {
    const groups = nodes.filter(n => n.id.startsWith('reader-settings-home-group:'));
    const badges = [];
    for (const group of groups) {
      findDescendants(group, n => n.type === 'Stack' && n.vp && Math.abs(n.vp.width - n.vp.height) <= 1.2 && n.vp.width >= 20 && n.vp.width <= 40, badges);
    }
    return badges;
  }
  if (m.ruleKind === 'generalSettingsCardRow') {
    const seen = new Set();
    const rows = [];
    for (const n of nodes) {
      if (n.type !== 'Row' || !n.vp || n.vp.width < windowWidthVp - 60 || n.vp.height < 40 || n.vp.height > 120) continue;
      if (n.id === 'reader-native-slot' || n.ancestors.some(a => a.id.startsWith('reader-native-slot:'))) continue;
      const hasKnownRowLabel = n.children.some(c => subtreeHas(c, x => ['App 主题', '减少动态效果', '点击当前底栏回顶部', '恢复默认设置'].includes(x.text)));
      if (hasKnownRowLabel && n.parent?.type === 'Column' && !seen.has(n)) {
        seen.add(n);
        rows.push(n);
      }
    }
    return rows;
  }
  if (m.ruleKind === 'generalSettingsSegmentedRow') {
    return nodes.filter(n =>
      n.type === 'Row' &&
      n.vp &&
      n.vp.width >= 140 &&
      n.vp.width <= 200 &&
      n.children.some(c => subtreeHas(c, x => ['跟随', '默认', '效果优先'].includes(x.text))),
    );
  }
  if (m.ruleKind === 'generalSettingsSwitchButton') {
    const results = [];
    for (const toggle of nodes.filter(n => n.id.startsWith('reader-toggle:') && n.vp && !isClippedAtBottom(n, viewportBottomVp))) {
      const containerRow = toggle.ancestors.slice().reverse().find(a => a.type === 'Row' && a.vp && a.vp.width >= 280);
      if (!containerRow) continue;
      const labelBtn = findDescendants(containerRow, c => c.type === 'Button' && c.vp && c.vp.width >= 180)[0];
      const textLeaves = labelBtn ? findDescendants(labelBtn, c => c.type === 'Text' && c.text.trim().length > 0) : [];
      if (labelBtn && textLeaves.length === 1) results.push(labelBtn);
    }
    return results;
  }
  if (m.ruleKind === 'sourceListRow') {
    const rows = [];
    for (const toggle of nodes.filter(n => n.id.startsWith('reader-toggle:') && n.vp && !isClippedAtBottom(n, viewportBottomVp))) {
      const listIndex = toggle.ancestors.findLastIndex(a => a.type === 'List');
      if (toggle.ancestors[listIndex]?.id !== 'reader-source-content') continue;
      const row = toggle.ancestors.slice(listIndex + 1).find(a => a.type === 'ListItem');
      if (row?.vp && !isScrollEdgeClipped(row) && !rows.includes(row)) rows.push(row);
    }
    return rows;
  }
  if (m.ruleKind === 'downloadBookCover') {
    const titlePrefix = 'reader-download:book-title:';
    return nodes.filter(n => n.id.startsWith(titlePrefix) && n.vp && n.vp.y2 < viewportBottomVp - 2 && n.vp.height >= 50)
      .map(row => {
        const coverId = 'reader-download:book-cover:' + row.id.slice(titlePrefix.length);
        const covers = row.children.filter(child => child.type === 'Stack' && child.id === coverId && nodes.includes(child));
        return covers.length === 1 ? covers[0] : undefined;
      });
  }
  return [];
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function formatRange(range) {
  return `[${range[0]}, ${range[1]}]vp`;
}

function auditGenericStructuralInvariants(nodes, checks, violations, viewportBottomVp) {
  const controlHosts = nodes.filter(
    n => (n.id === 'reader-control-content-host' || n.id === 'reader-control-direct-sheet-content-host') &&
      n.vp && n.vp.width > 1 && n.vp.height > 1,
  );
  if (controlHosts.length > 0) {
    const emptyHosts = controlHosts.filter(n => n.children.length === 0);
    const passed = emptyHosts.length === 0;
    checks.push({
      id: 'structural.emptyControlHost',
      label: '可见控制宿主容器内容非空',
      expected: 'children.length > 0',
      actual: passed ? `non-empty (${controlHosts.length})` : `empty (${emptyHosts.map(h => h.id).join(', ')})`,
      passed,
      severity: 'BLOCK',
    });
    if (!passed) {
      violations.push({
        ruleId: 'structural.emptyControlHost',
        label: '可见控制宿主容器内容非空',
        severity: 'BLOCK',
        expected: 'children.length > 0',
        actual: emptyHosts.map(h => h.id).join(', '),
      });
    }
  }

  const modalContainers = nodes.filter(
    n => /(?:^reader-control-motion-dock$|-sheet(?::|$)|-overlay(?::|$)|-dialog(?::|$)|-panel(?::|$))/.test(n.id) &&
      n.vp && n.vp.width > 1 && n.vp.height > 1,
  );
  if (modalContainers.length > 0) {
    const controlFails = [];
    for (const container of modalContainers) {
      const controls = findDescendants(container, n =>
        (n.type === 'Button' || n.type === 'TextInput') &&
        n.vp && n.vp.width > 0 && n.vp.height > 0 &&
        !n.ancestors.some(a => a !== container && (a.type === 'Scroll' || a.type === 'List') && a.ancestors.includes(container)));
      for (const control of controls) {
        const v = control.vp;
        const crushed = control.type === 'TextInput' ? (v.height < 28 || v.width < 40) : (v.height < 20 || v.width < 20);
        const clipped = v.x1 < container.vp.x1 - 2 || v.x2 > container.vp.x2 + 2 ||
          v.y1 < container.vp.y1 - 2 || v.y2 > container.vp.y2 + 2;
        if (crushed || clipped) {
          controlFails.push(`${control.type}${control.id ? `#${control.id}` : ''}(${round1(v.width)}x${round1(v.height)})`);
        }
      }
    }
    const passed = controlFails.length === 0;
    checks.push({
      id: 'structural.modalControlGeometry',
      label: '浮层/控制栏内交互控件未被裁剪或压扁',
      expected: 'in-bounds & uncrushed',
      actual: passed ? `ok (${modalContainers.length})` : controlFails.slice(0, 3).join('; '),
      passed,
      severity: 'BLOCK',
    });
    if (!passed) {
      violations.push({
        ruleId: 'structural.modalControlGeometry',
        label: '浮层/控制栏内交互控件未被裁剪或压扁',
        severity: 'BLOCK',
        expected: 'in-bounds & uncrushed',
        actual: controlFails.slice(0, 3).join('; '),
      });
    }
  }

  const footerDockIds = new Set([
    'reader-source-footer',
    'reader-bookshelf-multiselect-group',
    'reader-detail-primary-action',
    'reader-main-tab-bookshelf',
  ]);
  const dockNodes = nodes.filter(n => footerDockIds.has(n.id) && n.vp);
  if (dockNodes.length > 0) {
    const outOfBounds = dockNodes.filter(n => n.vp.y2 > viewportBottomVp + 2 || n.vp.height < 24);
    const passed = outOfBounds.length === 0;
    checks.push({
      id: 'structural.footerDockInBounds',
      label: '底栏/主操作区处于视口内且高度未塌陷',
      expected: `y2 <= ${round1(viewportBottomVp + 2)} & h >= 24vp`,
      actual: passed ? `ok (${dockNodes.length})` : outOfBounds.map(n => `${n.id}(y2=${round1(n.vp.y2)},h=${round1(n.vp.height)})`).join('; '),
      passed,
      severity: 'BLOCK',
    });
    if (!passed) {
      violations.push({
        ruleId: 'structural.footerDockInBounds',
        label: '底栏/主操作区处于视口内且高度未塌陷',
        severity: 'BLOCK',
        expected: `y2 <= ${round1(viewportBottomVp + 2)} & h >= 24vp`,
        actual: outOfBounds.map(n => `${n.id}(y2=${round1(n.vp.y2)},h=${round1(n.vp.height)})`).join('; '),
      });
    }
  }

  const selectTriggers = nodes.filter(
    n => n.type === 'Button' && n.vp && n.vp.width > 1 && n.vp.height > 1 &&
      (n.description === '已收起' || n.description === '已展开'),
  );
  if (selectTriggers.length > 0) {
    const blankTriggers = selectTriggers.filter(n =>
      !subtreeHas(n, x => x.type === 'Text' && x.text.trim().length > 0) && n.accessibilityText.trim().length === 0,
    );
    const passed = blankTriggers.length === 0;
    checks.push({
      id: 'structural.emptySelectTrigger',
      label: '下拉选择触发器文本非空',
      expected: 'non-empty label',
      actual: passed ? `ok (${selectTriggers.length})` : blankTriggers.map(n => `${round1(n.vp.width)}×${round1(n.vp.height)}vp`).join('; '),
      passed,
      severity: 'BLOCK',
    });
    if (!passed) {
      violations.push({
        ruleId: 'structural.emptySelectTrigger',
        label: '下拉选择触发器文本非空',
        severity: 'BLOCK',
        expected: 'non-empty label',
        actual: blankTriggers.map(n => `${round1(n.vp.width)}×${round1(n.vp.height)}vp`).join('; '),
      });
    }
  }
}

const GEOMETRY_TOLERANCE_VP = 2;
const CONTROL_FILL_IDS = ['reader-control-quick-content-surface', 'reader-control-full-content-surface'];
const BATCH_SELECTION_ACTIONS = new Set(['reader-source-batch-all', 'reader-source-batch-cancel']);
const BATCH_TASK_ACTION = /^reader-source-(?:batch-(?:enable|disable|group|check|delete)|group-(?:add-selected|assign|remove))$/;
const STANDARD_FOOTER_ACTION = /(?::(?:tools|import):footer$|^reader-source-v9-group-batch-ungrouped$)/;

function validBounds(rect) {
  return rect && rect.width > 0 && rect.height > 0;
}

function encloses(outer, inner) {
  const tolerance = GEOMETRY_TOLERANCE_VP;
  return Boolean(validBounds(outer) && validBounds(inner) &&
    inner.x1 >= outer.x1 - tolerance && inner.x2 <= outer.x2 + tolerance &&
    inner.y1 >= outer.y1 - tolerance && inner.y2 <= outer.y2 + tolerance);
}

function sameBounds(a, b) {
  return encloses(a, b) && encloses(b, a);
}

function paintedBehind(back, front) {
  if (back?.parent !== front?.parent || !back?.parent) return false;
  const backZ = Number(back.raw.attributes.zIndex ?? 0);
  const frontZ = Number(front.raw.attributes.zIndex ?? 0);
  return backZ < frontZ || (backZ === frontZ &&
    back.parent.children.indexOf(back) < front.parent.children.indexOf(front));
}

function pushBudget(checks, violations, id, label, expected, failures, measured) {
  const passed = failures.length === 0;
  const actual = passed ? measured : failures.join('; ');
  checks.push({ id, label, expected, actual, passed, severity: 'BLOCK' });
  if (!passed) violations.push({ ruleId: id, label, expected, actual, severity: 'BLOCK' });
}

function auditControlHomeFontBudget(parts, fontScale, checks, violations) {
  // At large type the quick home scrolls. origBounds preserves each complete
  // layout box when dumpLayout clips the visible part to the scroll viewport.
  const card = parts.find(n => n.id === 'reader-control-chapter-progress-card');
  const title = parts.find(n => n.id === 'reader-control-chapter-title-lane');
  const bookmark = parts.find(n => n.id === 'reader-control-chapter-bookmark-lane');
  const progress = parts.find(n => n.id === 'reader-control-chapter-progress-lane');
  if (!card && !title && !bookmark && !progress) return;

  const titleHeight = Math.max(44, Math.ceil(16.25 * fontScale) + 10);
  const bookmarkHeight = Math.max(34, Math.ceil(15 * fontScale) + 12, Math.ceil(13 * fontScale) + 12);
  const progressHeight = Math.max(44, Math.ceil(15 * fontScale) + 14);
  const cardHeight = titleHeight + bookmarkHeight + progressHeight + 2;
  const measurements = [
    ['title', title, titleHeight],
    ['bookmark', bookmark, bookmarkHeight],
    ['progress', progress, progressHeight],
    ['card', card, cardHeight],
  ];
  const failures = measurements.flatMap(([name, node, expected]) => {
    const height = node?.layoutVp?.height;
    return height === undefined || Math.abs(height - expected) > GEOMETRY_TOLERANCE_VP
      ? [`${name}=${height === undefined ? 'missing' : round1(height)}vp expected ${expected}vp`] : [];
  });
  if (card && title && bookmark && progress) {
    const lanes = [title, bookmark, progress];
    if (!lanes.every(lane => lane.ancestors.includes(card) && encloses(card.layoutVp, lane.layoutVp)) ||
      lanes.slice(1).some((lane, index) => lane.layoutVp.y1 < lanes[index].layoutVp.y2 - GEOMETRY_TOLERANCE_VP)) {
      failures.push('chapter lanes are detached, escape the card, or overlap');
    }
  }
  pushBudget(checks, violations, 'readerControl.controlFontBudget', '控制栏大字号章节卡布局预算',
    '完整标题、书签、进度各行随字号分配空间且互不重叠', failures,
    `fontScale=${fontScale}; title=${titleHeight}vp bookmark=${bookmarkHeight}vp progress=${progressHeight}vp card=${cardHeight}vp`);
}

function auditControlLayers(nodes, fontScale, largeType, checks, violations) {
  const dock = nodes.find(n => n.id === 'reader-control-direct-sheet-host' && n.vp?.height > 2) ??
    nodes.find(n => n.id === 'reader-control-motion-dock' && n.vp?.height > 2);
  if (!dock) return;

  const parts = nodes.filter(n => n.ancestors.includes(dock));
  const direct = dock.id === 'reader-control-direct-sheet-host';
  const prefix = direct ? 'reader-control-direct-sheet' : 'reader-control-motion';
  const shell = parts.find(n => n.id === `${prefix}-shell`);
  const clip = parts.find(n => n.id === `${prefix}-content-clip` ||
    (!direct && n.id === 'reader-control-motion-full-content-clip'));
  const host = parts.find(n => n.id === (direct ?
    'reader-control-direct-sheet-content-host' : 'reader-control-content-host'));
  if (!shell && !clip && !host) return;

  const inner = shell?.children.filter(n => n.type === 'Stack' && nodes.includes(n)) ?? [];
  const fills = nodes.filter(n => CONTROL_FILL_IDS.includes(n.id));
  const modules = nodes.filter(n => /^reader-control-module-(?:home|tts|autoPage|appearance|settings|directory|search|replace)$/.test(n.id));
  const homeModule = modules.find(n => n.id === 'reader-control-module-home');
  const chapterCards = nodes.filter(n => n.id === 'reader-control-chapter-progress-card');
  const home = homeModule !== undefined || chapterCards.length > 0;
  const frameLayers = nodes.filter(n => /^reader-control-(?:motion-(?:dock|shell|(?:full-)?content-clip)|direct-sheet-(?:host|shell|content-clip|content-host)|content-host)$/.test(n.id));
  const hasUnownedFrames = frameLayers.some(layer => layer !== dock && layer !== shell && layer !== clip && layer !== host);
  const full = clip?.id === 'reader-control-motion-full-content-clip';
  const fullFill = full && fills.length === 1 && fills[0].id === 'reader-control-full-content-surface' &&
    fills[0].parent === shell?.parent && shell?.parent === clip?.parent ? fills[0] : undefined;
  const expansion = fullFill?.opacity ?? 1;
  // During expansion the fill is already at its destination and the clip
  // interpolates from a quick frame that dumpLayout cannot measure.
  if (!home && !direct && !hasUnownedFrames && expansion > 0 && expansion < 1) return 'readerControl.secondaryLayering';
  const failures = [];
  if (hasUnownedFrames) failures.push('duplicated or detached control frame layer');
  // dumpLayout exposes clipping, stacking and input admission. The painted
  // outline's stroke thickness and colour are available only in screenshots.
  if (!shell || inner.length !== 1 || !sameBounds(dock.vp, shell.vp) || !sameBounds(shell.vp, inner[0]?.vp) ||
    shell.hitTestBehavior !== 'HitTestMode.None' || String(shell.raw.attributes.clip) !== 'false' ||
    String(inner[0]?.raw.attributes.clip) !== 'true') {
    failures.push('missing or misaligned passive outer shell / clipped inner material');
  }
  if (!clip || !host || !host.ancestors.includes(clip) || !sameBounds(clip.vp, host.vp) ||
    !encloses(shell?.vp, clip.vp) || String(clip.raw.attributes.clip) !== 'true' || !paintedBehind(shell, clip)) {
    failures.push('content host is missing, outside the shell, or behind the shell');
  }
  if (modules.length !== 1 || !modules[0].ancestors.includes(host) ||
      chapterCards.some(card => !card.ancestors.includes(homeModule))) {
    failures.push('control module is detached from its content host or the chapter card is outside the home module');
  }
  const moduleId = modules[0]?.id;
  const directory = moduleId === 'reader-control-module-directory';
  const requiresFill = !direct && (directory || (full &&
    (moduleId === 'reader-control-module-appearance' || moduleId === 'reader-control-module-settings')));
  const requiredFillId = full ? CONTROL_FILL_IDS[1] : CONTROL_FILL_IDS[0];
  if (requiresFill && !fills.some(fill => fill.id === requiredFillId)) failures.push('secondary module is missing its content fill');
  if ((!requiresFill && fills.length > 0) || fills.length > 1 || fills.some(fill =>
    fill.id !== requiredFillId || !encloses(shell?.vp, fill.vp) || !sameBounds(fill.vp, clip?.vp) ||
    !paintedBehind(shell, fill) || !paintedBehind(fill, clip) ||
    fill.hitTestBehavior !== 'HitTestMode.None' || String(fill.raw.attributes.enabled) !== 'false')) {
    failures.push('unexpected, overlapping, interactive, or misplaced secondary fill');
  }
  const layer = home ? 'homeLayering' : 'secondaryLayering';
  pushBudget(checks, violations, `readerControl.${layer}`, '控制栏轮廓宿主与内容分层',
    '外壳不裁剪，内层裁剪，内容置于其上且装饰层不接收输入', failures,
    `${dock.id}; ${fills.length} secondary fill`);
  if (fontScale > 1.05 && fontScale <= 2.05 && homeModule?.ancestors.includes(host)) {
    auditControlHomeFontBudget(parts.filter(n => n.ancestors.includes(homeModule)), fontScale, checks, violations);
  }
}

function sourceBatchActionsInTitleRow(cancel, action, list, viewport) {
  if (!cancel || !action) return false;
  const row = cancel.ancestors.findLast(n => n.type === 'Row' && action.ancestors.includes(n));
  return encloses(viewport, row?.vp) && encloses(row.vp, cancel.layoutVp) &&
    sameBounds(cancel.vp, cancel.layoutVp) &&
    encloses(row.vp, action.layoutVp) && sameBounds(action.vp, action.layoutVp) &&
    row.vp.y2 <= list.vp?.y1 + GEOMETRY_TOLERANCE_VP &&
    action.layoutVp.x1 >= cancel.layoutVp.x2 - GEOMETRY_TOLERANCE_VP;
}

function sourceBatchOverflowInHeader(nodes, cancel, list, viewport) {
  if (nodes.some(n => n.id === 'reader-source-batch-all')) return false;
  const menus = nodes.filter(n => n.type === 'Button' && n.id === 'reader-secondary-trailing-menu');
  return menus.length === 1 && sourceBatchActionsInTitleRow(cancel, menus[0], list, viewport);
}

function auditSourceFooter(nodes, viewport, fontScale, largeType, checks, violations) {
  const list = nodes.find(n => n.id === 'reader-source-content' && n.type === 'List');
  const footer = nodes.find(n => n.id === 'reader-source-footer');
  if (!list || !footer) return;

  const panel = footer.ancestors.slice().reverse().find(n => list.ancestors.includes(n) && n.type === 'Column');
  const footerButtons = nodes.filter(n => n.type === 'Button' && n.ancestors.includes(footer));
  const selectionInFooter = footerButtons.filter(n => BATCH_SELECTION_ACTIONS.has(n.id));
  const taskActions = footerButtons.filter(n => BATCH_TASK_ACTION.test(n.id));
  const standardActions = footerButtons.filter(n => STANDARD_FOOTER_ACTION.test(n.id));
  const batch = taskActions.length > 0 || selectionInFooter.length > 0;
  const buttons = batch ? taskActions.concat(selectionInFooter) : standardActions;
  const failures = [];
  const listVisibleWidth = Math.min(list.vp?.x2, panel?.vp?.x2, viewport?.x2) -
    Math.max(list.vp?.x1, panel?.vp?.x1, viewport?.x1);
  const listVisibleTop = Math.max(list.vp?.y1, panel?.vp?.y1, viewport?.y1);
  const listVisibleHeight = Math.min(list.vp?.y2, panel?.vp?.y2, viewport?.y2) - listVisibleTop;
  const listVisibleAboveFooter = footer.vp?.y1 - listVisibleTop;
  // The catalog keeps at least one 44vp unobstructed list target above the
  // floating dock and grants the footer at most 40% of the panel's height.
  const footerLimit = Math.floor((panel?.layoutVp?.height ?? 0) * .40);
  if (!encloses(viewport, footer.vp) || !encloses(panel?.vp, footer.vp) ||
    !(Math.min(listVisibleWidth, listVisibleHeight) >= 44 - GEOMETRY_TOLERANCE_VP &&
      listVisibleAboveFooter >= 44 - GEOMETRY_TOLERANCE_VP && footer.vp.height <= footerLimit + GEOMETRY_TOLERANCE_VP)) {
    failures.push('footer exceeds its viewport allocation or consumes the list touch lane');
  }
  if (batch) {
    const cancel = nodes.find(n => n.id === 'reader-source-batch-cancel' && !n.ancestors.includes(footer) && validBounds(n.layoutVp));
    const selectAll = nodes.find(n => n.id === 'reader-source-batch-all' && !n.ancestors.includes(footer) && validBounds(n.layoutVp));
    const selectionInHeader = selectAll !== undefined || sourceBatchOverflowInHeader(nodes, cancel, list, viewport);
    const hasTaskControl = taskActions.some(n => n.id !== 'reader-source-batch-delete' && validBounds(n.layoutVp));
    const sortedTasks = taskActions.slice().sort((a, b) => (a.layoutVp?.x1 ?? 0) - (b.layoutVp?.x1 ?? 0));
    const rowTops = taskActions.map(n => n.layoutVp?.y1 ?? Infinity);
    const sameRow = taskActions.length > 0 &&
      Math.max(...rowTops) - Math.min(...rowTops) <= GEOMETRY_TOLERANCE_VP &&
      sortedTasks.every((n, i) => validBounds(n.layoutVp) &&
        (i === 0 || n.layoutVp.x1 >= sortedTasks[i - 1].layoutVp.x2 - GEOMETRY_TOLERANCE_VP));
    if (!cancel || !selectionInHeader || selectionInFooter.length > 0 || standardActions.length > 0 ||
      !hasTaskControl || !sameRow) {
      failures.push('batch selection must stay in header and batch task actions must occupy one single non-overlapping row');
    }
  }
  const visibleButtons = buttons.filter(n => validBounds(n.vp));
  if (visibleButtons.length === 0 || !visibleButtons.every(n => encloses(footer.vp, n.vp))) {
    failures.push('no visible footer action or action paint escapes the footer');
  }
  const rule = batch ? 'source.batchFooterGeometry' : 'source.footerGeometry';
  pushBudget(checks, violations, rule, batch ? '书源管理批量底栏布局预算' : '书源管理底栏布局预算',
    '底栏留在窗口内并保留 44×44vp 列表区域，批量选择位于顶栏且操作单行排列', failures,
    `${visibleButtons.length} visible actions; footer=${round1(footer.vp?.height)}vp <= ${footerLimit}vp`);

  // The import and tools targets keep the same minimum width and height at every scale.
  const sizedButtons = largeType ? visibleButtons : visibleButtons.filter(n => n.id.endsWith(':footer'));
  if (sizedButtons.length > 0) {
    const height = batch
      ? Math.ceil(52 + 12 * Math.max(0, Math.min(1.4, fontScale) - 1))
      : 44;
    const invalidButtons = sizedButtons.filter(n => !validBounds(n.layoutVp) ||
      Math.abs(n.layoutVp.height - height) > GEOMETRY_TOLERANCE_VP || n.layoutVp.width < 44 - GEOMETRY_TOLERANCE_VP);
    pushBudget(checks, violations, 'source.footerFontBudget', '书源底栏操作尺寸',
      `width >= ${44 - GEOMETRY_TOLERANCE_VP}vp and height ${height}±${GEOMETRY_TOLERANCE_VP}vp at ${fontScale}x`,
      invalidButtons.map(n => `${n.id}=${round1(n.layoutVp?.width)}×${round1(n.layoutVp?.height)}vp`),
      `${sizedButtons.length} actions measured at ${fontScale}x`);
  }
}

export function treesStructurallyStable(treeA, treeB, tolerancePx = 2) {
  const flatA = flattenNodes(treeA, 1).filter(n => n.id && n.vp);
  const flatB = flattenNodes(treeB, 1).filter(n => n.id && n.vp);
  const keyNode = id => id === 'reader-control-motion-dock' ||
    id === 'reader-control-motion-shell' ||
    id === 'reader-control-direct-sheet-shell' ||
    CONTROL_FILL_IDS.includes(id) ||
    id === 'reader-source-footer' ||
    id === 'reader-source-batch-cancel' ||
    id === 'reader-source-batch-delete' ||
    id === 'reader-main-tab-bookshelf' ||
    id === 'reader-bookshelf-more-sheet' ||
    id === 'reader-detail-primary-action' ||
    /(?:-overlay|-sheet|-dialog)(?::[^:\s]+)?$/.test(id);
  const mapA = new Map(flatA.filter(n => keyNode(n.id)).map(n => [n.id, n.vp]));
  const mapB = new Map(flatB.filter(n => keyNode(n.id)).map(n => [n.id, n.vp]));
  const drifts = [];
  for (const id of new Set([...mapA.keys(), ...mapB.keys()])) {
    const a = mapA.get(id);
    const b = mapB.get(id);
    if (!a || !b) {
      drifts.push(`${id}: presence changed`);
      continue;
    }
    if (Math.abs(a.x1 - b.x1) > tolerancePx || Math.abs(a.y1 - b.y1) > tolerancePx ||
      Math.abs(a.width - b.width) > tolerancePx || Math.abs(a.height - b.height) > tolerancePx) {
      drifts.push(`${id}: [${a.x1},${a.y1},${a.width}x${a.height}] -> [${b.x1},${b.y1},${b.width}x${b.height}]`);
    }
  }
  return { stable: drifts.length === 0, drifts };
}

// The compact source budget belongs to the painted Row. The enclosing Button
// and the two-line reading card have their own geometry in the detail tree.
function bookDetailRules(rules, nodes, width, viewportBottomVp) {
  return rules.flatMap(rule => {
    const targets = selectRuleNodes(rule, nodes, width, viewportBottomVp);
    if (rule.id === 'bookDetail.inlineSourceButton') {
      const pills = targets.map(button => nodes.find(n => n.id === 'reader-detail-source-pill' &&
        n.type === 'Row' && n.vp && n.ancestors.includes(button)));
      return [
        { ...rule, id: 'bookDetail.inlineSourceTarget', label: '书籍详情换源点击区域',
          height: [44, 48], width: [44, width], targets },
        { ...rule, label: '书籍详情换源胶囊高度', required: targets.length > 0,
          targets: pills.every(Boolean) ? pills : [] },
      ];
    }
    if (rule.id === 'bookDetail.chapterPreviewRows') {
      const reading = targets.filter(n => n.id === 'reader-detail-preview-reading');
      const withProgress = nodes.some(n => n.id === 'reader-detail-reading-progress' &&
        n.ancestors.some(parent => reading.includes(parent)));
      return [
        { ...rule, targets: targets.filter(n => n.id !== 'reader-detail-preview-reading') },
        { ...rule, id: 'bookDetail.readingCard', label: '书籍详情当前阅读卡高度与边距',
          height: withProgress ? [75, 79] : [64, 68], insetX: rule.insetX + 12, targets: reading },
      ];
    }
    return [rule];
  });
}

export function auditDumpLayout(tree, options = {}) {
  const contract = loadDesignSizeContract();
  const density = resolveDensity(tree, options.density, contract);
  const fontScale = Number.isFinite(options.fontScale) && options.fontScale > 0 ? options.fontScale : 1;
  const nodes = activeNodes(nonSystemNodes(flattenNodes(tree, density)));
  const viewport = boundsInVp(tree?.attributes?.bounds, density);
  const windowWidthVp = viewport?.width ?? contract.narrowViewportWidthVp;
  const windowHeightVp = viewport?.height ?? 809.1;
  const viewportBottomVp = viewport?.y2 ?? windowHeightVp;
  const screen = options.screen && options.screen !== 'auto' ? options.screen : detectDumpLayoutScreen(tree, density);
  const screenRules = contract.dumpLayoutBudgets[screen];
  const responsiveNonDefault = fontScale > 1.05 || windowWidthVp >= 600;
  // Only mounted, fixed-size toolbar controls retain their default box at every font scale and window width.
  const rules = responsiveNonDefault ? screenRules?.filter(rule => FIXED_SHELF_CONTROLS.has(rule.match?.id) &&
    nodes.some(n => n.id === rule.match.id && n.vp)) : screenRules;
  const largeType = fontScale >= 1.55 && fontScale <= 2.05;

  const checks = [];
  const violations = [];
  let matchedRuleCount = 0;
  const inQuickSecondary = screen === 'readerControlQuick' &&
    !nodes.some(n => n.id === 'reader-control-chapter-progress-card') &&
    (nodes.some(n => n.id === 'reader-control-quick-content-surface') ||
      nodes.some(n => /^reader-control-module-(?:tts|autoPage|appearance|settings|directory|search|replace)$/.test(n.id)));
  auditGenericStructuralInvariants(nodes, checks, violations, viewportBottomVp);
  const structuralCheckCount = checks.length;
  const pendingControlRule = auditControlLayers(nodes, fontScale, largeType, checks, violations);
  const pendingRules = pendingControlRule ? [pendingControlRule] : [];
  auditSourceFooter(nodes, viewport, fontScale, largeType, checks, violations);
  const hasR12Budget = checks.length > structuralCheckCount;
  const batchFooterPassed = checks.some(check => check.id === 'source.batchFooterGeometry' && check.passed);

  if (!rules?.length) {
    const hasBlock = violations.some(v => v.severity === 'BLOCK');
    const hasWarn = violations.some(v => v.severity === 'WARN');
    return {
      source: options.source ?? 'unknown',
      screen,
      coverage: hasR12Budget ? (responsiveNonDefault ? 'responsive-budgeted' : 'budgeted')
        : (responsiveNonDefault ? 'responsive-structural' : 'structural-only'),
      density,
      fontScale,
      windowWidthVp: round1(windowWidthVp),
      windowHeightVp: round1(windowHeightVp),
      status: hasBlock ? 'FAIL' : pendingRules.length > 0 ? 'UNSUPPORTED' : hasWarn ? 'WARN' :
        (hasR12Budget || (responsiveNonDefault && checks.length > 0) ? 'PASS' : 'UNSUPPORTED'),
      checks,
      violations,
      pendingRules,
    };
  }

  const activeRules = screen === 'bookDetail' ? bookDetailRules(rules, nodes, windowWidthVp, viewportBottomVp) : rules;
  for (const rule of activeRules) {
    const severity = rule.severity ?? 'BLOCK';
    if (rule.match?.verticalGapFromId) {
      const topNode = nodes.find(n => n.id === rule.match.verticalGapFromId && n.vp);
      const bottomNode = nodes.find(n => n.id === rule.match.toId && n.vp);
      if (topNode && bottomNode) matchedRuleCount += 1;
      if (!topNode || !bottomNode) {
        const required = rule.required === true;
        checks.push({
          id: rule.id,
          label: rule.label,
          expected: required ? `gap <= ${rule.maxGap}vp` : 'optional (endpoints not mounted)',
          actual: required ? 'not_found' : 'optional (not mounted)',
          passed: !required,
          severity,
        });
        if (required) {
          violations.push({
            ruleId: rule.id,
            label: rule.label,
            severity,
            expected: `gap <= ${rule.maxGap}vp`,
            actual: 'missing endpoint nodes',
          });
        }
        continue;
      }
      const gap = round1(bottomNode.vp.y1 - topNode.vp.y2);
      const passed = gap <= rule.maxGap;
      checks.push({
        id: rule.id,
        label: rule.label,
        expected: `<= ${rule.maxGap}vp`,
        actual: `${gap}vp`,
        passed,
        severity,
      });
      if (!passed) {
        violations.push({
          ruleId: rule.id,
          label: rule.label,
          severity,
          expected: `<= ${rule.maxGap}vp`,
          actual: `${gap}vp`,
        });
      }
      continue;
    }

    const targets = rule.targets ?? selectRuleNodes(rule, nodes, windowWidthVp, viewportBottomVp);
    if (targets.length === 0) {
      const filterScrollWitness = rule.id === 'sourceManagement.filterBlockInset' ?
        sourceFilterScrollWitness(nodes, viewport, batchFooterPassed) : undefined;
      if (filterScrollWitness === 'batch') matchedRuleCount += 1;
      const scrolledSourceFilter = filterScrollWitness !== undefined;
      const ruleRequired = Boolean(rule.required) && !scrolledSourceFilter &&
        !(inQuickSecondary && (rule.id === 'readerControl.chapterProgressCard' || rule.id === 'readerControl.chapterBookmarkLane'));
      const passed = !ruleRequired;
      checks.push({
        id: rule.id,
        label: rule.label,
        expected: ruleRequired ? 'present' : 'optional (no visible items)',
        actual: scrolledSourceFilter ? 'scrolled above the native list viewport' : '0 nodes',
        passed,
        severity,
      });
      if (!passed) {
        violations.push({
          ruleId: rule.id,
          label: rule.label,
          severity,
          expected: 'required node present',
          actual: 'missing',
        });
      }
      continue;
    }

    matchedRuleCount += 1;
    const expectedParts = [];
    if (rule.width) expectedParts.push(`w=${formatRange(rule.width)}`);
    if (rule.height) expectedParts.push(`h=${formatRange(rule.height)}`);
    if (Array.isArray(rule.allowedInsetX) && rule.allowedInsetX.length > 0) {
      expectedParts.push(`insetX∈[${rule.allowedInsetX.join(',')}]±${rule.insetTolerance}vp`);
    } else if (rule.insetX !== undefined) {
      expectedParts.push(`insetX=${rule.insetX}±${rule.insetTolerance}vp`);
    }
    if (rule.aspectRatio) expectedParts.push(`ratio=[${rule.aspectRatio[0]}, ${rule.aspectRatio[1]}]`);

    const failingSamples = [];
    const actualSamples = [];

    for (const target of targets) {
      const v = target?.vp;
      if (v === undefined) {
        failingSamples.push('missing cover frame');
        actualSamples.push('missing cover frame');
        continue;
      }
      const height = FIXED_SHELF_CONTROLS.has(target.id) ? fixedShelfControlHeight(target) : v.height;
      const insetLeft = round1(v.x1);
      const insetRight = round1(windowWidthVp - v.x2);
      const ratio = v.height > 0 ? Math.round((v.width / v.height) * 1000) / 1000 : 0;
      const sampleDesc = `${round1(v.width)}×${round1(height)}vp inset(${insetLeft},${insetRight})`;
      actualSamples.push(sampleDesc);

      let failReason = '';
      if (rule.width && (v.width < rule.width[0] - 0.1 || v.width > rule.width[1] + 0.1)) {
        failReason += `w=${round1(v.width)}vp `;
      }
      if (rule.height && (height < rule.height[0] - 0.1 || height > rule.height[1] + 0.1)) {
        failReason += `h=${round1(height)}vp `;
      }
      if (Array.isArray(rule.allowedInsetX) && rule.allowedInsetX.length > 0) {
        const tol = rule.insetTolerance ?? 1.5;
        const matched = rule.allowedInsetX.some(
          allowed => Math.abs(insetLeft - allowed) <= tol && Math.abs(insetRight - allowed) <= tol,
        );
        if (!matched) {
          failReason += `inset=(${insetLeft},${insetRight})vp `;
        }
      } else if (rule.insetX !== undefined) {
        const tol = rule.insetTolerance ?? 1.5;
        if (Math.abs(insetLeft - rule.insetX) > tol || Math.abs(insetRight - rule.insetX) > tol) {
          failReason += `inset=(${insetLeft},${insetRight})vp `;
        }
      }
      if (rule.aspectRatio && (ratio < rule.aspectRatio[0] || ratio > rule.aspectRatio[1])) {
        failReason += `ratio=${ratio} `;
      }
      if (failReason) failingSamples.push(failReason.trim());
    }

    const uniqueSamples = [...new Set(actualSamples)].slice(0, 3).join('; ');
    const uniqueFails = [...new Set(failingSamples)].slice(0, 3).join('; ');
    const passed = failingSamples.length === 0;
    checks.push({
      id: rule.id,
      label: rule.label,
      expected: expectedParts.join(', '),
      actual: `${uniqueSamples} (${targets.length})`,
      passed,
      severity,
    });
    if (!passed) {
      violations.push({
        ruleId: rule.id,
        label: rule.label,
        severity,
        expected: expectedParts.join(', '),
        actual: uniqueFails,
      });
    }
  }

  if (activeRules.length > 0 && matchedRuleCount === 0) {
    violations.push({
      ruleId: 'structural.noMatchedBudgetRules',
      label: '预算页面未命中任何契约规则',
      severity: 'BLOCK',
      expected: `matchedRuleCount > 0 (0/${activeRules.length})`,
      actual: '0 matched rules',
    });
  }

  const hasBlock = violations.some(v => v.severity === 'BLOCK');
  const hasWarn = violations.some(v => v.severity === 'WARN');
  return {
    source: options.source ?? 'unknown',
    screen,
    coverage: responsiveNonDefault ? 'responsive-budgeted' : 'budgeted',
    density,
    matchedRuleCount,
    pendingRules,
    fontScale,
    windowWidthVp: round1(windowWidthVp),
    windowHeightVp: round1(windowHeightVp),
    status: hasBlock ? 'FAIL' : pendingRules.length > 0 ? 'UNSUPPORTED' : hasWarn ? 'WARN' : 'PASS',
    checks,
    violations,
  };
}

const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function renderLayoutAuditMarkdown(results) {
  const lines = ['# HarmonyOS UI Layout Size Audit', ''];
  const alerts = results.flatMap(r => r.violations.map(v => ({ source: r.source, screen: r.screen, ...v })));
  if (alerts.length > 0) {
    lines.push('## Alerts', '');
    for (const a of alerts) {
      lines.push(`- **[${a.severity}] ${a.source} (${a.screen}) · ${a.ruleId}**: ${a.label} — expected \`${a.expected}\`, got \`${a.actual}\``);
    }
    lines.push('');
  }
  for (const r of results) {
    lines.push(`## ${r.source} · \`${r.screen}\` · ${r.status} (${r.windowWidthVp}×${r.windowHeightVp}vp @${r.density}x)`, '');
    lines.push('| Rule | Target | Expected | Measured | Status |', '| --- | --- | --- | --- | --- |');
    for (const c of r.checks) {
      lines.push(`| \`${c.id}\` | ${c.label} | ${c.expected} | ${c.actual} | ${c.passed ? 'PASS' : c.severity} |`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function renderLayoutAuditHtml(results) {
  const alerts = results.flatMap(r => r.violations.map(v => ({ source: r.source, screen: r.screen, ...v })));
  const unsupportedResults = results.filter(r => r.status === 'UNSUPPORTED');
  const alertHtml = alerts.length > 0
    ? `<section class="alerts"><h2>Alerts (${alerts.length})</h2><ul>${alerts.map(a =>
        `<li class="${a.severity.toLowerCase()}"><strong>[${escapeHtml(a.severity)}] ${escapeHtml(a.source)} (${escapeHtml(a.screen)})</strong> · ${escapeHtml(a.label)}: expected <code>${escapeHtml(a.expected)}</code>, actual <code>${escapeHtml(a.actual)}</code></li>`,
      ).join('')}</ul></section>`
    : (results.length === 0 || unsupportedResults.length > 0)
      ? `<section class="alerts warn"><h2>Audit Incomplete / UNSUPPORTED (${results.length === 0 ? '0 dumps' : `${unsupportedResults.length} UNSUPPORTED`})</h2><p>${results.length === 0 ? 'No layout dumps were audited.' : `${unsupportedResults.length} dump(s) reported UNSUPPORTED and could not verify size budgets.`}</p></section>`
      : '<section class="alerts pass"><h2>No Violations</h2><p>All audited dumps satisfy design size budgets.</p></section>';

  const sections = results.map(r => `
<section class="card">
  <h3>${escapeHtml(r.source)} · <code>${escapeHtml(r.screen)}</code> · <span class="badge ${r.status.toLowerCase()}">${escapeHtml(r.status)}</span> (${r.windowWidthVp}×${r.windowHeightVp}vp @${r.density}x)</h3>
  <table>
    <thead><tr><th>Rule</th><th>Target</th><th>Expected</th><th>Measured</th><th>Status</th></tr></thead>
    <tbody>${r.checks.map(c =>
      `<tr class="${c.passed ? 'ok' : 'bad'}"><td><code>${escapeHtml(c.id)}</code></td><td>${escapeHtml(c.label)}</td><td>${escapeHtml(c.expected)}</td><td>${escapeHtml(c.actual)}</td><td>${c.passed ? 'PASS' : escapeHtml(c.severity)}</td></tr>`,
    ).join('')}</tbody>
  </table>
</section>`).join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>HarmonyOS UI Layout Size Audit</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; margin: 24px; background: #f4efe6; color: #1d1b18; }
  .alerts, .card { background: #fbf8f2; border: 1px solid #d5cec4; border-radius: 14px; padding: 16px; margin-bottom: 18px; }
  .alerts.pass { border-color: #1f3d31; }
  .badge { padding: 2px 8px; border-radius: 999px; font-size: 12px; }
  .badge.pass { background: #e8eee7; color: #1f3d31; }
  .badge.fail { background: #fbe9e7; color: #b83b32; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e7e4db; }
  tr.bad td { background: #fff0ee; color: #8c231c; }
</style>
</head>
<body>
<h1>HarmonyOS UI Layout Size Audit (墨纸青松 2.0)</h1>
${alertHtml}
${sections}
</body>
</html>`;
}
