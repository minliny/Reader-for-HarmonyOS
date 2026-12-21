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

function scrolledChapterCardHeight(node) {
  const { vp, layoutVp } = node;
  const scroll = node.ancestors.findLast(ancestor => ancestor.type === 'Scroll');
  const viewport = scroll?.vp;
  // Read the laid-out height only when the QuickHome Scroll viewport accounts for the visible clip.
  if (viewport && scroll.id === 'reader-control-module-home' && layoutVp &&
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
const QUICK_NAV_ENTRY_IDS = [
  'reader-control-entry-autoPage',
  'reader-control-entry-tts',
  'reader-control-entry-appearance',
  'reader-control-entry-settings',
];
const QUICK_UNIFIED_MODULES = new Map([
  ['reader-control-module-autoPage', { key: 'autoPage', groupId: 'reader-control-auto-page-content-group', requiresThreeRows: true }],
  ['reader-control-module-tts', { key: 'tts', groupId: 'reader-control-tts-content-group', requiresThreeRows: true }],
  ['reader-control-module-appearance', { key: 'appearance', groupId: 'reader-control-appearance-content-group', requiresThreeRows: false }],
  ['reader-control-module-settings', { key: 'settings', groupId: 'reader-control-settings-content-group', requiresThreeRows: false }],
]);

function parseBorderScalar(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const match = value.trim().match(/^(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*(vp|px|lpx|fp)?$/i);
    return match ? Number(match[1]) : 0;
  }
  return 0;
}

function isOpaqueBorderColor(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'object') {
    const hasHorizontal = 'start' in value || 'end' in value;
    const left = hasHorizontal ? value.start : value.left;
    const right = hasHorizontal ? value.end : value.right;
    return [value.top, right, value.bottom, left].every(isOpaqueBorderColor);
  }
  const color = String(value).trim().toLowerCase();
  if (!color || color === 'transparent' || color === 'color.transparent' || color === 'none') return false;
  if (/^#00[0-9a-f]{6}$/.test(color) || /^#[0-9a-f]{3}0$/.test(color)) return false;
  const rgba = color.match(/^rgba\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([^)]+)\)$/);
  if (rgba && Number(rgba[1]) <= 0) return false;
  return true;
}

function isVisibleBorderStyle(value) {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value === 'object') {
    const hasHorizontal = 'start' in value || 'end' in value;
    const left = hasHorizontal ? value.start : value.left;
    const right = hasHorizontal ? value.end : value.right;
    return [value.top, right, value.bottom, left].every(isVisibleBorderStyle);
  }
  const style = String(value).trim().toLowerCase();
  return style !== 'none' && style !== 'borderstyle.none';
}

function isPositiveBorderWidth(value) {
  if (value && typeof value === 'object') {
    const hasHorizontal = 'start' in value || 'end' in value;
    const left = hasHorizontal ? value.start : value.left;
    const right = hasHorizontal ? value.end : value.right;
    return [value.top, right, value.bottom, left].every(edge => parseBorderScalar(edge) > 0);
  }
  return parseBorderScalar(value) > 0;
}

function isClosedBorder(node) {
  const attrs = node?.raw?.attributes ?? {};
  const shorthand = attrs.border && typeof attrs.border === 'object' ? attrs.border : undefined;
  const rawStyle = attrs.borderStyle ?? shorthand?.style;
  const rawColor = attrs.borderColor ?? shorthand?.color;
  const rawWidth = attrs.borderWidth ?? shorthand?.width;
  return isVisibleBorderStyle(rawStyle) && isOpaqueBorderColor(rawColor) && isPositiveBorderWidth(rawWidth);
}

function isUitestDumpWithoutBorderAttrs(nodes, group) {
  const hasBorderAttrs = n => {
    const attrs = n.raw?.attributes ?? {};
    return 'borderWidth' in attrs || 'borderColor' in attrs || 'borderStyle' in attrs || 'border' in attrs;
  };
  if (nodes.some(hasBorderAttrs)) return false;
  const hasDumpMeta = n => {
    const attrs = n.raw?.attributes ?? {};
    return 'hashcode' in attrs && 'origBounds' in attrs;
  };
  if (group) return hasDumpMeta(group);
  const metaCount = nodes.filter(hasDumpMeta).length;
  return nodes.length > 0 && metaCount >= Math.ceil(nodes.length / 2);
}

function validLayoutVp(node) {
  return validBounds(node?.layoutVp) ? node.layoutVp : (validBounds(node?.vp) ? node.vp : undefined);
}

function resolveQuickContentGroup(moduleNode, moduleSpec, nodes) {
  const exact = nodes.filter(n => n.id === moduleSpec.groupId);
  if (exact.length > 0) return exact;
  // Legacy Appearance/Settings dumps mount an unnamed fixed outer Stack directly wrapping the Scroll viewport.
  if (!moduleSpec.requiresThreeRows && moduleNode?.type === 'Scroll' && moduleNode.parent?.type === 'Stack' &&
    !moduleNode.parent.id && nodes.includes(moduleNode.parent)) {
    return [moduleNode.parent];
  }
  return [];
}

function getDockNavButtons(dock, nodes) {
  const seen = [];
  const duplicates = [];
  for (const id of QUICK_NAV_ENTRY_IDS) {
    const matches = nodes.filter(n => n.id === id && n.ancestors.includes(dock) && validBounds(n.vp));
    if (matches.length === 1) seen.push(matches[0]);
    else if (matches.length > 1) {
      seen.push(matches[0]);
      duplicates.push(`${id} (x${matches.length})`);
    }
  }
  return { navButtons: seen, duplicates };
}

function findInnerScroll(group, nodes) {
  return findDescendants(group, n => nodes.includes(n) && n.type === 'Scroll' && validBounds(n.vp));
}

function findNavCircle(buttonNode, nodes) {
  const candidates = findDescendants(buttonNode, n =>
    nodes.includes(n) && ['Stack', 'Row', 'Column', 'Circle'].includes(n.type) && validBounds(n.vp) &&
    Math.abs(n.vp.width - n.vp.height) <= 2 && n.vp.width >= 28 && n.vp.width <= 56);
  // Prefer the innermost square carrier (e.g. Button > Column > Stack(42x42) over any outer square wrapper).
  const withIcon = candidates.filter(n => n.children.some(c =>
    ['SymbolGlyph', 'Image', 'Text'].includes(c.type)));
  return withIcon.length > 0 ? withIcon[withIcon.length - 1] : candidates[candidates.length - 1];
}

function auditQuickScrollReachability(innerScroll, scrollContentHeight, failures) {
  if (!innerScroll || scrollContentHeight === undefined) return;
  if (scrollContentHeight <= innerScroll.vp.height + GEOMETRY_TOLERANCE_VP) return;
  if (innerScroll.vp.height < 44) {
    failures.push(`Scroll viewport crushed to ${round1(innerScroll.vp.height)}vp while content needs ${round1(scrollContentHeight)}vp`);
  }
  if (String(innerScroll.raw?.attributes?.scrollable ?? 'true') === 'false' ||
    String(innerScroll.raw?.attributes?.enabled ?? 'true') === 'false' ||
    innerScroll.hitTestBehavior === 'HitTestMode.None') {
    failures.push('Scroll viewport is disabled/non-scrollable while content overflows (last row unreachable)');
  }
}

function auditQuickModuleGroup(nodes, dock, host, moduleNode, moduleSpec, fontScale, checks, violations, pendingRules) {
  const { navButtons, duplicates: navDuplicates } = getDockNavButtons(dock, nodes);
  const grabberNodes = nodes.filter(n => n.id === 'reader-control-island-grabber');
  const groups = resolveQuickContentGroup(moduleNode, moduleSpec, nodes);
  const group = groups.length === 1 ? groups[0] : undefined;
  const isUitest = isUitestDumpWithoutBorderAttrs(nodes, group);
  const failures = [];
  if (navDuplicates.length > 0) {
    failures.push(`duplicate bottom navigation entries inside dock: ${navDuplicates.join(', ')}`);
  }

  let innerScroll;
  if (groups.length !== 1) {
    failures.push(`expected exactly 1 unified content group (${moduleSpec.groupId}), found ${groups.length}`);
  } else {
    if (!group.ancestors.includes(host)) {
      failures.push(`${moduleSpec.groupId} must be owned inside reader-control-content-host`);
    }
    if (group.ancestors.some(a => a.type === 'Scroll')) {
      failures.push(`${moduleSpec.groupId} must stay fixed outside Scroll so its outline cannot scroll away`);
    }
    if (!isUitest && !isClosedBorder(group)) {
      failures.push(`${moduleSpec.groupId} is missing a visible closed border`);
    }
    if (navButtons.some(nav => nav.ancestors.includes(group) || encloses(group.vp, nav.vp))) {
      failures.push(`${moduleSpec.groupId} must not enclose bottom navigation`);
    }
    if (grabberNodes.some(grabber => grabber.ancestors.includes(group) || encloses(group.vp, grabber.vp))) {
      failures.push(`${moduleSpec.groupId} must not enclose grab handle`);
    }
    const innerScrolls = findInnerScroll(group, nodes);
    if (innerScrolls.length !== 1) {
      failures.push(`expected 1 Scroll viewport inside ${moduleSpec.groupId}, found ${innerScrolls.length}`);
    } else {
      innerScroll = innerScrolls[0];
      if (!encloses(group.vp, innerScroll.vp)) {
        failures.push(`Scroll viewport escapes ${moduleSpec.groupId}`);
      }
    }
    if (validBounds(host?.vp) && validBounds(group.vp)) {
      const topDrift = Math.abs(group.vp.y1 - host.vp.y1);
      const bottomDrift = Math.abs(host.vp.y2 - group.vp.y2);
      const leftDrift = Math.abs(group.vp.x1 - host.vp.x1);
      const rightDrift = Math.abs(group.vp.x2 - host.vp.x2);
      if (topDrift > GEOMETRY_TOLERANCE_VP || bottomDrift > GEOMETRY_TOLERANCE_VP ||
        leftDrift > GEOMETRY_TOLERANCE_VP || rightDrift > GEOMETRY_TOLERANCE_VP) {
        failures.push(`frame misaligned with content slot: delta(t=${round1(group.vp.y1 - host.vp.y1)},b=${round1(host.vp.y2 - group.vp.y2)},l=${round1(group.vp.x1 - host.vp.x1)},r=${round1(host.vp.x2 - group.vp.x2)})vp`);
      }
    }
  }

  // Duplicate closed border wrapping group inside content host, or placed between group and moduleNode.
  if (group && !isUitest) {
    const duplicateBorders = nodes.filter(n =>
      n !== group && (
        (n.ancestors.includes(host) && group.ancestors.includes(n)) ||
        (n.ancestors.includes(group) && moduleNode.ancestors.includes(n))
      ) && isClosedBorder(n));
    if (duplicateBorders.length > 0) {
      failures.push(`found ${duplicateBorders.length} duplicate outer closed border(s) wrapping ${moduleSpec.groupId}`);
    }
  }

  const scrollChildVp = validLayoutVp(innerScroll?.children.find(c => nodes.includes(c) && validLayoutVp(c)));
  if (!moduleSpec.requiresThreeRows && group && innerScroll) {
    auditQuickScrollReachability(innerScroll, scrollChildVp?.height, failures);
  }

  if (moduleSpec.requiresThreeRows && group) {
    if (!isUitest) {
      const rowBoxes = nodes.filter(n =>
        n !== group &&
        n.ancestors.includes(group) &&
        n.type !== 'Button' &&
        n.type !== 'Divider' &&
        !n.ancestors.some(a => a.type === 'Button') &&
        !navButtons.some(nav => nav === n || n.ancestors.includes(nav)) &&
        isClosedBorder(n));
      if (rowBoxes.length > 0) {
        failures.push(`found ${rowBoxes.length} separate inner row borders instead of 1 unified group`);
      }
    }

    const playbackId = moduleSpec.key === 'autoPage' ? 'reader-control-auto-page-transport-toggle' : 'reader-control-tts-transport-toggle';
    const sliderId = moduleSpec.key === 'autoPage' ? 'reader-auto-speed-slider' : 'reader-control-tts-rate-slider';
    const timerId = moduleSpec.key === 'autoPage' ? 'reader-control-auto-page-timer-cycle' : 'reader-control-tts-timer-cycle';
    const moreId = moduleSpec.key === 'autoPage' ? 'reader-control-auto-page-more' : 'reader-control-tts-more-button';
    const requiredControls = [
      ['playback', nodes.find(n => n.id === playbackId && validLayoutVp(n))],
      ['slider', nodes.find(n => n.id === sliderId && validLayoutVp(n))],
      ['timer', nodes.find(n => n.id === timerId && validLayoutVp(n))],
      ['more', nodes.find(n => n.id === moreId && validLayoutVp(n))],
    ];
    for (const [label, ctrl] of requiredControls) {
      if (!ctrl) {
        failures.push(`missing required ${label} row control inside ${moduleSpec.groupId}`);
      } else if (!ctrl.ancestors.includes(group)) {
        failures.push(`${label} row control is detached outside ${moduleSpec.groupId}`);
      }
    }

    const playbackCtrl = requiredControls[0][1];
    const sliderCtrl = requiredControls[1][1];
    const timerCtrl = requiredControls[2][1];
    const moreCtrl = requiredControls[3][1];
    const playbackVp = validLayoutVp(playbackCtrl);
    const sliderVp = validLayoutVp(sliderCtrl);
    const timerVp = validLayoutVp(timerCtrl);
    const moreVp = validLayoutVp(moreCtrl);
    if (sliderVp && playbackVp && timerVp && moreVp &&
      (playbackVp.y2 > sliderVp.y1 + GEOMETRY_TOLERANCE_VP ||
       sliderVp.y2 > Math.min(timerVp.y1, moreVp.y1) + GEOMETRY_TOLERANCE_VP)) {
      failures.push('playback, slider and timer controls overlap or are out of order');
    }
    const row3Inner = timerCtrl && moreCtrl
      ? timerCtrl.ancestors.findLast(a =>
        moreCtrl.ancestors.includes(a) &&
        a !== group &&
        a !== innerScroll &&
        (!playbackCtrl || !playbackCtrl.ancestors.includes(a)) &&
        (!sliderCtrl || !sliderCtrl.ancestors.includes(a)))
      : undefined;
    const row3Slot = timerCtrl && moreCtrl && innerScroll
      ? timerCtrl.ancestors.find(a =>
        moreCtrl.ancestors.includes(a) &&
        a.parent?.type === 'Column' &&
        a.parent.parent === innerScroll &&
        (!playbackCtrl || !playbackCtrl.ancestors.includes(a)) &&
        (!sliderCtrl || !sliderCtrl.ancestors.includes(a)))
      : undefined;
    const row3Vp = validLayoutVp(row3Slot ?? row3Inner);
    const row3InnerVp = row3Inner && row3Inner !== row3Slot ? validLayoutVp(row3Inner) : undefined;
    const scrollContentHeight = scrollChildVp?.height ?? (
      row3Vp && playbackVp ? (row3Vp.y2 - playbackVp.y1) : undefined
    );
    auditQuickScrollReachability(innerScroll, scrollContentHeight, failures);
    const fitsWithoutScroll = scrollContentHeight === undefined || !innerScroll
      ? true
      : scrollContentHeight <= innerScroll.vp.height + GEOMETRY_TOLERANCE_VP;
    if (fitsWithoutScroll && innerScroll) {
      for (const [label, ctrl] of requiredControls) {
        if (ctrl && (!sameBounds(ctrl.vp, validLayoutVp(ctrl)) || !encloses(innerScroll.vp, ctrl.vp))) {
          failures.push(`${label} control is clipped despite enough room in the viewport`);
        }
      }
    }
    if (fontScale <= 1.05 && innerScroll && timerVp && moreVp &&
      timerCtrl.ancestors.includes(group) && moreCtrl.ancestors.includes(group) && fitsWithoutScroll) {
      const tailGap = row3Vp ? (group.vp.y2 - row3Vp.y2) : (group.vp.y2 - Math.max(timerVp.y2, moreVp.y2));
      if (row3Vp && tailGap > 4) {
        failures.push(`dead bottom slack after last row: ${round1(tailGap)}vp (must distribute space across rows instead of dumping below row 3)`);
      }
      if (row3Vp) {
        const innerTopPad = Math.min(timerVp.y1, moreVp.y1) - row3Vp.y1;
        const innerBottomPad = row3Vp.y2 - Math.max(timerVp.y2, moreVp.y2);
        if (innerBottomPad - innerTopPad > 6) {
          failures.push(`unbalanced bottom padding inside last row: top=${round1(innerTopPad)}vp bottom=${round1(innerBottomPad)}vp`);
        }
        if (row3InnerVp) {
          const flexTopPad = Math.min(timerVp.y1, moreVp.y1) - row3InnerVp.y1;
          const flexBottomPad = row3InnerVp.y2 - Math.max(timerVp.y2, moreVp.y2);
          if (flexBottomPad - flexTopPad > 6) {
            failures.push(`unbalanced bottom padding inside last row: top=${round1(flexTopPad)}vp bottom=${round1(flexBottomPad)}vp`);
          }
        }
      } else if (tailGap > 22) {
        failures.push(`excessive empty space below last row controls: ${round1(tailGap)}vp`);
      }
    }
  }

  if (failures.length > 0) {
    pushBudget(checks, violations, 'readerControl.quickContentGroup', '快捷控制面板共框与内容归属',
      '唯一闭合外框固定在滚动视口外并与内容槽位对齐，三行归属框内且余量均衡分配，抓手与导航在框外',
      failures, `${moduleNode.id}; groups=${groups.length}`);
    return;
  }
  if (isUitest) {
    // Geometry and ownership passed, but uitest dumpLayout strips border stroke attributes globally; keep stroke pending screenshot proof.
    pendingRules.push('readerControl.quickContentGroup.stroke');
    checks.push({
      id: 'readerControl.quickContentGroup',
      label: '快捷控制面板共框与内容归属（几何）',
      expected: '固定外框与槽位对齐、框内滚动、业务行归属完整且余量均衡（描边待截图核验）',
      actual: `${moduleNode.id}; geometry=PASS; stroke=UNVERIFIED(uitest-omits-border)`,
      passed: true,
      verification: 'UNVERIFIED',
      severity: 'BLOCK',
    });
    return;
  }
  pushBudget(checks, violations, 'readerControl.quickContentGroup', '快捷控制面板共框与内容归属',
    '唯一闭合外框固定在滚动视口外并与内容槽位对齐，三行归属框内且余量均衡分配，抓手与导航在框外',
    [], `${moduleNode.id}; groups=${groups.length}; stroke=verified`);
}

// A visible top bar takes at least 88vp. In a short window the bar can stay
// mounted with opacity zero. Its top still marks the system inset, but its
// height is no longer reserved. Inspect only siblings of this active dock.
function quickDockCapacity(viewport, nodes) {
  if (!validBounds(viewport)) return Infinity;
  const dock = nodes.find(n => n.id === 'reader-control-motion-dock' && validBounds(n.vp));
  const bottom = Math.min(viewport.y2 - 20, dock?.vp.y2 ?? viewport.y2);
  const bar = dock?.parent?.children.find(n => n.id === 'reader-control-motion-topbar' && validBounds(n.layoutVp));
  const hidden = bar ? isInactiveSubtreeRoot(bar) : bottom - viewport.y1 - 88 < 184;
  const top = hidden ? Math.max(viewport.y1 + 19, bar?.layoutVp.y1 ?? viewport.y1)
    : Math.max(viewport.y1 + 88, bar ? bar.layoutVp.y2 + 8 : viewport.y1);
  return Math.max(0, bottom - top);
}

// A regular dock has three distinct gaps. In particular the button is not the navigation row.
// Allow pixel rounding, but do not accept the former 15vp touch gap as the 17vp design target.
function auditQuickNavigation(rule, dock, slot, frame, buttons, circles, fontScale, capacity, failures) {
  const navigation = buttons[0].ancestors.findLast(n =>
    n.ancestors.includes(dock) && buttons.every(button => button.ancestors.includes(n)));
  const top = dock.vp.y1;
  const check = (name, actual, target) => {
    if (!Number.isFinite(target) || Math.abs(actual - target) > 1) {
      failures.push(`${name}=${round1(actual)}vp, expected ${target}±1vp`);
    }
  };
  if (!validBounds(navigation?.vp)) {
    failures.push('missing shared navigation container inside dock');
    return 'navigation=missing';
  }
  const nav = navigation.vp;
  const gap = nav.y1 - slot.vp.y2;
  check('slot->navigation', gap, rule.quickSlotToNavigation);
  if (!encloses(dock.vp, nav)) failures.push('navigation container escapes dock');
  const regular = fontScale <= 1.05;
  const designBottom = rule.quickSlotTop + rule.quickSlotHeight;
  const slotTop = frame ? rule.quickSlotTop : designBottom - rule.quickHomeNaturalHeight;
  // Only a constrained viewport moves the lower edge. Its bottom reserve stays fixed.
  const slotBottom = capacity < rule.quickDockHeight
    ? dock.vp.height - (rule.quickDockHeight - designBottom) : designBottom;
  const navigationTop = slotBottom + rule.quickSlotToNavigation;
  const touchTop = slotBottom + rule.quickSlotToNavTouch;
  const circleGap = rule.quickNavigationCircleTop - designBottom;
  if (regular) {
    check('dock.height', dock.vp.height, Math.min(rule.quickDockHeight, capacity));
    check('slot.top', slot.vp.y1 - top, slotTop);
    check('slot.height', slot.vp.height, slotBottom - slotTop);
    check('slot.bottom', slot.vp.y2 - top, slotBottom);
    if (frame) {
      check('frame.top', frame.vp.y1 - top, slotTop);
      check('frame.bottom', frame.vp.y2 - top, slotBottom);
    }
    check('navigation.top', nav.y1 - top, navigationTop);
    check('navigation.height', nav.height, rule.quickNavigationHeight);
    check('navigation.bottom', nav.y2 - top, navigationTop + rule.quickNavigationHeight);
  }
  const firstTop = Math.min(...buttons.map(n => n.vp.y1));
  const lastBottom = Math.max(...buttons.map(n => n.vp.y2));
  for (const { id, vp } of buttons) {
    if (!encloses(nav, vp)) failures.push(`${id} escapes navigation container`);
    check(`${id} aligned top`, vp.y1, firstTop);
    check(`${id} aligned bottom`, vp.y2, lastBottom);
    check(`${id} centered`, (vp.y1 + vp.y2) / 2, (nav.y1 + nav.y2) / 2);
    if (Math.round(vp.height) < rule.quickNavigationButtonHeight || Math.round(vp.height - nav.height) > 0) {
      failures.push(`${id} touch.height=${round1(vp.height)}vp outside [${rule.quickNavigationButtonHeight},${round1(nav.height)}]vp`);
    }
    if (regular) {
      check(`${id} slot->touch`, vp.y1 - slot.vp.y2, rule.quickSlotToNavTouch);
      check(`${id} touch.top`, vp.y1 - top, touchTop);
      check(`${id} touch.height`, vp.height, rule.quickNavigationButtonHeight);
      check(`${id} touch.bottom`, vp.y2 - top, touchTop + rule.quickNavigationButtonHeight);
    }
  }
  for (const { btn, circle } of circles) {
    check(`${btn.id} circle.width`, circle.vp.width, rule.quickNavigationCircleSize);
    check(`${btn.id} circle.height`, circle.vp.height, rule.quickNavigationCircleSize);
    if (regular) {
      check(`${btn.id} circle.top`, circle.vp.y1 - top, slotBottom + circleGap);
      check(`${btn.id} frame->circle`, circle.vp.y1 - (frame ?? slot).vp.y2, circleGap);
    }
  }
  return `slot=${round1(slot.vp.y1 - top)}..${round1(slot.vp.y2 - top)}vp; ` +
    `navigation=${round1(nav.y1 - top)}..${round1(nav.y2 - top)}vp; slot->navigation=${round1(gap)}vp`;
}

function auditQuickBottomGapRule(rule, nodes, fontScale, capacity, checks, violations) {
  const severity = rule.severity ?? 'BLOCK';
  const maxGap = rule.maxGap ?? 26;
  const minGap = rule.minGap ?? 0;
  const maxSlotInsetDiff = rule.maxSlotInsetDiff ?? 2;
  const dock = nodes.find(n => n.id === 'reader-control-motion-dock' && validBounds(n.vp));
  if (!dock) {
    if (nodes.some(n => n.id === 'reader-control-direct-sheet-host' && validBounds(n.vp)) &&
      !nodes.some(n => n.id === 'reader-control-motion-dock')) {
      return { matched: false };
    }
    pushBudget(checks, violations, rule.id, rule.label, 'reader-control-motion-dock present',
      ['missing reader-control-motion-dock'], 'missing dock');
    return { matched: false };
  }
  if (nodes.some(n => n.id === 'reader-control-motion-full-content-clip' && n.ancestors.includes(dock)) &&
    nodes.some(n => n.id === 'reader-control-full-content-surface' && n.ancestors.includes(dock)) &&
    !nodes.some(n => n.id === 'reader-control-motion-content-clip' && n.ancestors.includes(dock))) {
    return { matched: false };
  }

  const clip = nodes.find(n => n.id === 'reader-control-motion-content-clip' && n.ancestors.includes(dock) && validBounds(n.vp));
  const host = nodes.find(n => n.id === 'reader-control-content-host' && n.ancestors.includes(dock) && validBounds(n.vp));
  const legacySurface = nodes.find(n => n.id === 'reader-control-quick-content-surface' && n.ancestors.includes(dock) && validBounds(n.vp));
  const slot = clip ?? host ?? legacySurface;
  const modules = nodes.filter(n => n.ancestors.includes(dock) &&
    /^reader-control-module-(?:home|tts|autoPage|appearance|settings|directory|search|replace)$/.test(n.id));
  const activeModule = modules.length === 1 ? modules[0] : undefined;
  const unifiedSpec = activeModule ? QUICK_UNIFIED_MODULES.get(activeModule.id) : undefined;
  const unifiedGroups = unifiedSpec ? resolveQuickContentGroup(activeModule, unifiedSpec, nodes) : [];
  const group = unifiedSpec ? (unifiedGroups.length === 1 && validBounds(unifiedGroups[0].vp) ? unifiedGroups[0] : undefined) :
    (legacySurface ?? slot);

  const { navButtons, duplicates: navDuplicates } = getDockNavButtons(dock, nodes);
  const minimalHomeLegacy = !unifiedSpec && modules.length === 0 && !clip && !host &&
    nodes.some(n => n.id === 'reader-control-chapter-progress-card' && n.ancestors.includes(dock)) &&
    navButtons.length === 1 && navButtons[0].id === 'reader-control-entry-autoPage';
  const navReady = minimalHomeLegacy || (navButtons.length === QUICK_NAV_ENTRY_IDS.length && navDuplicates.length === 0);
  const failures = [];
  const prototype = Boolean(unifiedSpec) || activeModule?.id === 'reader-control-module-home';
  const expected = `slot/frame->navTouch in [${minGap}, ${maxGap}]vp, |slotSlack| <= ${maxSlotInsetDiff}vp` +
    (prototype ? `; slot->navigation=${rule.quickSlotToNavigation}vp, regular touch gap=${rule.quickSlotToNavTouch}vp` : '');

  if (modules.length > 1) failures.push(`expected 1 active control module, found ${modules.length}`);
  if (navDuplicates.length > 0) failures.push(`duplicate bottom navigation entries: ${navDuplicates.join(', ')}`);
  if (!slot) failures.push('missing content slot endpoint');
  if (!group) failures.push(unifiedSpec ? `missing unified frame (${unifiedSpec.groupId})` : 'missing quick content endpoint');
  if (unifiedSpec && group && host && !group.ancestors.includes(host)) {
    failures.push(`${unifiedSpec.groupId} must be owned inside reader-control-content-host`);
  }
  if (!navReady && navDuplicates.length === 0) failures.push(`expected 4 nav entry buttons, found ${navButtons.length}`);

  let actualSummary = 'missing endpoints';
  if (slot && group && navReady) {
    const navTouchTop = Math.min(...navButtons.map(n => n.vp.y1));
    const navTouchBottom = Math.max(...navButtons.map(n => n.vp.y2));
    const circles = navButtons.map(btn => ({ btn, circle: findNavCircle(btn, nodes) })).filter(entry => entry.circle);
    const slotToNavTouch = round1(navTouchTop - slot.vp.y2);
    const groupToNavTouch = round1(navTouchTop - group.vp.y2);
    const slotBottomSlack = round1(slot.vp.y2 - group.vp.y2);
    const slotTopSlack = round1(group.vp.y1 - slot.vp.y1);
    const navCircleTop = circles.length > 0 ? Math.min(...circles.map(entry => entry.circle.vp.y1)) : undefined;
    const groupToNavCircle = navCircleTop !== undefined ? round1(navCircleTop - group.vp.y2) : undefined;
    const navToDockBottom = round1(dock.vp.y2 - navTouchBottom);

    if (slotToNavTouch < minGap - GEOMETRY_TOLERANCE_VP) failures.push(`slot overlaps nav touch (${slotToNavTouch}vp)`);
    if (slotToNavTouch > maxGap) failures.push(`slot->navTouch=${slotToNavTouch}vp > ${maxGap}vp`);
    if (groupToNavTouch < minGap - GEOMETRY_TOLERANCE_VP) failures.push(`frame overlaps nav touch (${groupToNavTouch}vp)`);
    if (groupToNavTouch > maxGap) failures.push(`frame->navTouch=${groupToNavTouch}vp > ${maxGap}vp`);
    if (navToDockBottom < -GEOMETRY_TOLERANCE_VP) failures.push(`nav escapes dock bottom (${navToDockBottom}vp)`);
    const navigationSummary = prototype
      ? auditQuickNavigation(rule, dock, slot, unifiedSpec ? group : undefined, navButtons, circles, fontScale, capacity, failures) : '';
    if (unifiedSpec) {
      if (circles.some(({ circle }) => circle.vp.y1 - navCircleTop > GEOMETRY_TOLERANCE_VP)) {
        failures.push('visible navigation circles are not aligned');
      }
      if (slotBottomSlack > maxSlotInsetDiff) {
        failures.push(`frame bottom lifted above slot by ${slotBottomSlack}vp (max ${maxSlotInsetDiff}vp)`);
      } else if (slotBottomSlack < -maxSlotInsetDiff) {
        failures.push(`frame bottom overflows slot by ${round1(-slotBottomSlack)}vp`);
      }
      if (Math.abs(slotTopSlack) > maxSlotInsetDiff) {
        failures.push(`frame top misaligned vs slot by ${slotTopSlack}vp`);
      }
    }
    if (groupToNavCircle !== undefined && groupToNavCircle < -GEOMETRY_TOLERANCE_VP) {
      failures.push(`frame overlaps nav visible circle (${groupToNavCircle}vp)`);
    }
    if (!minimalHomeLegacy && circles.length < navButtons.length) {
      failures.push(`only ${circles.length}/${navButtons.length} nav buttons expose a visible circle`);
    }
    if (circles.some(({ btn, circle }) => !encloses(btn.vp, circle.vp))) {
      failures.push('nav visible circle escapes its touch button bounds');
    }
    actualSummary = `slot->navTouch=${slotToNavTouch}vp; frame->navTouch=${groupToNavTouch}vp; slotBottomSlack=${slotBottomSlack}vp` +
      (groupToNavCircle !== undefined ? `; frame->navCircle=${groupToNavCircle}vp` : '; frame->navCircle=not_mounted') +
      `; navToDockBottom=${navToDockBottom}vp` + (navigationSummary ? `; ${navigationSummary}` : '');
  }

  const passed = failures.length === 0;
  checks.push({
    id: rule.id,
    label: rule.label,
    expected,
    actual: passed ? actualSummary : `${failures.join('; ')} (${actualSummary})`,
    passed,
    severity,
  });
  if (!passed) {
    violations.push({
      ruleId: rule.id,
      label: rule.label,
      severity,
      expected,
      actual: failures.join('; '),
    });
  }
  return { matched: Boolean(slot && group && navReady) };
}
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

function auditControlLayers(nodes, fontScale, largeType, checks, violations, pendingRules) {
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
  const unifiedSpec = !direct && !full && moduleId ? QUICK_UNIFIED_MODULES.get(moduleId) : undefined;
  if (unifiedSpec) {
    auditQuickModuleGroup(nodes, dock, host, modules[0], unifiedSpec, fontScale, checks, violations, pendingRules);
  }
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
    id === 'reader-control-motion-content-clip' ||
    id === 'reader-control-content-host' ||
    id === 'reader-control-island-grabber' ||
    QUICK_NAV_ENTRY_IDS.includes(id) ||
    /^reader-control-(?:auto-page|tts|appearance|settings)-content-group$/.test(id) ||
    CONTROL_FILL_IDS.includes(id) ||
    id === 'reader-source-footer' ||
    id === 'reader-source-batch-cancel' ||
    id === 'reader-source-batch-delete' ||
    id === 'reader-main-tab-bookshelf' ||
    id === 'reader-bookshelf-more-sheet' ||
    id === 'reader-detail-primary-action' ||
    /(?:-overlay|-sheet|-dialog)(?::[^:\s]+)?$/.test(id);
  const mapOf = list => {
    const counts = new Map();
    const first = new Map();
    for (const n of list.filter(item => keyNode(item.id))) {
      counts.set(n.id, (counts.get(n.id) ?? 0) + 1);
      if (!first.has(n.id)) first.set(n.id, n.vp);
    }
    return { counts, first };
  };
  const infoA = mapOf(flatA);
  const infoB = mapOf(flatB);
  const drifts = [];
  for (const id of new Set([...infoA.first.keys(), ...infoB.first.keys()])) {
    const cA = infoA.counts.get(id) ?? 0;
    const cB = infoB.counts.get(id) ?? 0;
    if (cA !== cB || cA > 1 || cB > 1) {
      drifts.push(`${id}: count ${cA}->${cB}`);
      continue;
    }
    const a = infoA.first.get(id);
    const b = infoB.first.get(id);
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
  // Only mounted, fixed-size toolbar controls retain their default box at every font scale and window width;
  // quick control bottom-gap / frame alignment invariants remain active at every font scale and window size.
  const rules = responsiveNonDefault ? screenRules?.filter(rule =>
    (FIXED_SHELF_CONTROLS.has(rule.match?.id) && nodes.some(n => n.id === rule.match.id && n.vp)) ||
    rule.match?.controlQuickBottomGap === true) : screenRules;
  const largeType = fontScale >= 1.55 && fontScale <= 2.05;

  const checks = [];
  const violations = [];
  const pendingRules = [];
  let matchedRuleCount = 0;
  const inQuickSecondary = screen === 'readerControlQuick' &&
    !nodes.some(n => n.id === 'reader-control-chapter-progress-card') &&
    (nodes.some(n => n.id === 'reader-control-quick-content-surface') ||
      nodes.some(n => /^reader-control-module-(?:tts|autoPage|appearance|settings|directory|search|replace)$/.test(n.id)));
  auditGenericStructuralInvariants(nodes, checks, violations, viewportBottomVp);
  const structuralCheckCount = checks.length;
  const pendingControlRule = auditControlLayers(nodes, fontScale, largeType, checks, violations, pendingRules);
  if (pendingControlRule) pendingRules.push(pendingControlRule);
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
  const capacity = screen === 'readerControlQuick' ? quickDockCapacity(viewport, nodes) : Infinity;
  for (const original of activeRules) {
    const rule = original.id === 'readerControl.dockHeight' && capacity < contract.constants.READER_CONTROL_REGULAR_DOCK_HEIGHT
      ? { ...original, height: [capacity - 1, capacity + 1] } : original;
    const severity = rule.severity ?? 'BLOCK';
    if (rule.match?.controlQuickBottomGap) {
      if (auditQuickBottomGapRule(rule, nodes, fontScale, capacity, checks, violations).matched) matchedRuleCount += 1;
      continue;
    }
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
      const height = FIXED_SHELF_CONTROLS.has(target.id)
        ? fixedShelfControlHeight(target)
        : (rule.id === 'readerControl.chapterProgressCard'
            ? scrolledChapterCardHeight(target)
            : v.height);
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
      const statusText = !c.passed ? c.severity : c.verification === 'UNVERIFIED' ? 'UNVERIFIED' : 'PASS';
      lines.push(`| \`${c.id}\` | ${c.label} | ${c.expected} | ${c.actual} | ${statusText} |`);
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
    <tbody>${r.checks.map(c => {
      const pending = c.passed && c.verification === 'UNVERIFIED';
      const rowClass = !c.passed ? 'bad' : pending ? 'pending' : 'ok';
      const statusText = !c.passed ? escapeHtml(c.severity) : pending ? 'UNVERIFIED' : 'PASS';
      return `<tr class="${rowClass}"><td><code>${escapeHtml(c.id)}</code></td><td>${escapeHtml(c.label)}</td><td>${escapeHtml(c.expected)}</td><td>${escapeHtml(c.actual)}</td><td>${statusText}</td></tr>`;
    }).join('')}</tbody>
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
  tr.pending td { background: #fdf5e4; color: #8a5a12; }
</style>
</head>
<body>
<h1>HarmonyOS UI Layout Size Audit (墨纸青松 2.0)</h1>
${alertHtml}
${sections}
</body>
</html>`;
}
