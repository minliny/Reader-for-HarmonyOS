import { evaluateTransitionInvariants, readerTransitionLaunchNodes } from '../../entry/src/main/ets/ui/layout/TransitionInvariantEvaluator.ts';
import { readFocusedWindow } from '../../tools/ui-contract/collectors/harmonyos/focus-window.mjs';

export const LAYOUT_MARKER = 'READER_LAYOUT_INVARIANTS ';
export const TRANSITION_MARKER = 'READER_TRANSITION_INVARIANTS ';
export const FRAME_MARKER = 'READER_TRANSITION_FRAMES ';
const TRANSITION_BEGIN_MARKER = 'READER_TRANSITION_BEGIN ';
export const SHARE_MARKER = 'READER_JOURNEY_SHARE ';
const TTS_AUDITION_MARKER = 'READER_VM_TTS_AUDITION ';
const FONT_SCALE_TOLERANCE = 0.05;

function fontScaleMatches(expected, observed) {
  if (!expected || expected === 'actual') return true;
  const target = Number(expected);
  return observed >= target - FONT_SCALE_TOLERANCE && observed <= target + FONT_SCALE_TOLERANCE;
}

export function verticalSwipeLane(viewport, fromY, toY, obstructions) {
  const [left, , right] = viewport;
  const middle = Math.round((left + right) / 2);
  const top = Math.min(fromY, toY);
  const bottom = Math.max(fromY, toY);
  const margin = 4;
  const start = left + margin;
  const end = right - margin;
  if (start > end) return undefined;
  const blocked = obstructions.filter(box => box[1] <= bottom && box[3] >= top)
    .map(box => [Math.max(start, box[0] - margin), Math.min(end, box[2] + margin)])
    .filter(([first, last]) => first <= last)
    .sort((a, b) => a[0] - b[0]);
  if (!blocked.some(([first, last]) => first <= middle && middle <= last)) return middle;

  let cursor = start;
  let bestWidth = 0;
  let lane;
  for (const [first, last] of [...blocked, [end + 1, end + 1]]) {
    const width = first - cursor;
    if (width > bestWidth) {
      bestWidth = width;
      lane = Math.floor(cursor + (width - 1) / 2);
    }
    cursor = Math.max(cursor, last + 1);
  }
  return lane;
}

export const supportedVmDimensions = {
  material: { values: ['native', 'performance'], control: 'Reader settings', observe: 'effective material policy' },
  motion: { values: ['standard', 'reduced'], control: 'Reader settings', observe: 'effective motion preference' },
  scheme: { values: ['day', 'night'], control: 'Reader settings', observe: 'effective App scheme' },
  readingMode: { values: ['paged', 'continuous'], control: 'reading settings', observe: 'native stage identity' },
  fontScale: { values: ['actual', '1.3', '1.6', '1.75', '2.0'], control: 'requires provisioned VM or physical device', observe: 'native metrics' },
  window: { values: ['actual', 'portrait', 'landscape', 'narrow', 'tablet'], control: 'requires provisioned VM or physical device', observe: 'native metrics' },
};

export function vmJourneyMatrix(values) {
  const options = new Map([
    ['material', values.material], ['motion', values.motion], ['scheme', values.scheme],
    ['readingMode', values['reading-mode']], ['fontScale', values['font-scale']], ['window', values.window],
  ]);
  let profiles = [{}];
  for (const [dimension, option] of options) {
    if (option === undefined) continue;
    const choices = [...new Set(option.split(',').map(value => value.trim()))];
    if (choices.some(value => !supportedVmDimensions[dimension].values.includes(value))) {
      throw Error(`Invalid ${dimension} matrix values: ${option}`);
    }
    profiles = profiles.flatMap(profile => choices.map(value => ({ ...profile, [dimension]: value })));
    if (profiles.length > 32) throw Error('Select at most 32 VM matrix profiles per invocation');
  }
  return profiles.map(dimensions => ({
    id: Object.entries(dimensions).map(([name, value]) => `${name}-${value}`).join('_') || 'observed-default',
    dimensions,
  }));
}

export function filterProfilesForJourney(profiles, supportedDimensions = Object.keys(supportedVmDimensions)) {
  const supported = new Set(supportedDimensions);
  const inapplicableDimensions = new Set();
  const seen = new Set();
  const effectiveProfiles = [];
  for (const profile of profiles) {
    const filtered = {};
    for (const [key, value] of Object.entries(profile.dimensions ?? {})) {
      if (supported.has(key)) filtered[key] = value;
      else inapplicableDimensions.add(key);
    }
    const id = Object.entries(filtered).map(([name, value]) => `${name}-${value}`).join('_') || 'observed-default';
    if (seen.has(id)) continue;
    seen.add(id);
    effectiveProfiles.push({ id, dimensions: filtered });
  }
  return {
    profiles: effectiveProfiles,
    inapplicableDimensions: [...inapplicableDimensions].sort(),
  };
}

export function matchesVmEnvironment(profile, report) {
  const expected = profile.dimensions;
  const environment = report.environment;
  if (!environment || !Number.isFinite(environment.fontScale) || !Number.isFinite(environment.widthVp) ||
    !Number.isFinite(environment.heightVp) || environment.widthVp <= 0 || environment.heightVp <= 0 ||
    typeof environment.reducedMotion !== 'boolean' || !['native', 'fallback', 'performance'].includes(environment.material) ||
    !['day', 'night'].includes(report.scheme)) return ['缺少完整的原生环境回执'];
  const mismatches = [];
  if (expected.material && expected.material !== environment.material) mismatches.push('材质模式');
  if (expected.motion && (expected.motion === 'reduced') !== environment.reducedMotion) mismatches.push('减弱动效');
  if (expected.scheme && expected.scheme !== report.scheme) mismatches.push('应用主题');
  if (!fontScaleMatches(expected.fontScale, environment.fontScale)) mismatches.push('系统字号需要对应配置的 VM 或真机');
  const { widthVp, heightVp } = environment;
  const windowMatches = expected.window === 'portrait' ? heightVp >= widthVp :
    expected.window === 'landscape' ? widthVp > heightVp :
    expected.window === 'narrow' ? widthVp <= 320 :
    expected.window === 'tablet' ? widthVp >= 600 : true;
  if (!windowMatches) mismatches.push('窗口尺寸需要对应配置的 VM 或真机');
  return mismatches;
}

export function nativeInputMethodVisible(tree) {
  return tree.children.some(({ attributes }) => attributes?.type === 'root' && attributes.visible === 'true' &&
    attributes.bundleName === 'com.huawei.hmos.inputmethod');
}

export function journeyFocusWindow(stdout) {
  const focus = readFocusedWindow(stdout);
  if (!focus || focus.type === '2110') return undefined;
  const { id, name } = focus;
  if (/^minliny\d*$/u.test(name)) return { id, kind: 'reader' };
  if (/^(?:SCBDesktop|Launcher)\d*$/u.test(name)) return { id, kind: 'desktop' };
  return undefined;
}

export function records(text, marker) {
  return String(text).split(/\r?\n/).flatMap(line => {
    const index = line.indexOf(marker);
    const pid = index < 0 ? undefined : /\s(\d+)\s+\d+\s+[VDIWEF]\s/u.exec(line.slice(0, index))?.[1];
    return pid ? [{ pid, line, payload: line.slice(index + marker.length) }] : [];
  });
}

function parse(payload) {
  try { return JSON.parse(payload); } catch { return undefined; }
}

export function layoutReports(text, pid) {
  return records(text, LAYOUT_MARKER).filter(row => row.pid === pid).map(row => parse(row.payload))
    .filter(row => row?.schemaVersion === 2 && Number.isSafeInteger(row.sequence) && row.sequence > 0)
    .sort((a, b) => a.sequence - b.sequence);
}

/** Includes recordings already in flight when a new action is about to dispatch. */
export function transitionWatermark(text, pid, reports) {
  let sequence = reports.at(-1)?.sequence ?? 0;
  for (const row of records(text, TRANSITION_BEGIN_MARKER)) {
    if (row.pid !== pid || !/^[1-9]\d*$/.test(row.payload)) continue;
    const begin = Number(row.payload);
    if (Number.isSafeInteger(begin)) sequence = Math.max(sequence, begin);
  }
  return sequence;
}

export function shareReports(text, pid) {
  return records(text, SHARE_MARKER).filter(row => row.pid === pid).flatMap(row => {
    const match = /^([1-9]\d*) (presented|dismissed|shown|unavailable|unsafe)$/u.exec(row.payload.trim());
    if (!match || !Number.isSafeInteger(Number(match[1]))) return [];
    return [{ operationId: Number(match[1]), state: match[2] }];
  });
}

export function ttsAuditionReports(text, pid) {
  return records(text, TTS_AUDITION_MARKER).filter(row => row.pid === pid).map(row => parse(row.payload))
    .filter(row => row?.schemaVersion === 1 && Number.isSafeInteger(row.operationId) && row.operationId > 0 &&
      ['started', 'completed', 'failed', 'unavailable'].includes(row.state) &&
      (row.code === undefined || typeof row.code === 'string' && /^[a-z][a-z0-9-]{0,63}$/u.test(row.code)));
}

export function transitionReports(text, pid) {
  const chunks = new Map();
  for (const row of records(text, FRAME_MARKER).filter(row => row.pid === pid)) {
    const match = /^(\d+)\/(\d+)\/(\d+) ([\s\S]*)$/u.exec(row.payload);
    if (!match) continue;
    const sequence = Number(match[1]);
    const index = Number(match[2]);
    const count = Number(match[3]);
    if (count < 1 || count > 512 || index < 0 || index >= count) continue;
    const entry = chunks.get(sequence) ?? { count, parts: new Map(), inconsistent: false };
    if (entry.count !== count || (entry.parts.has(index) && entry.parts.get(index) !== match[4])) entry.inconsistent = true;
    entry.parts.set(index, match[4]);
    chunks.set(sequence, entry);
  }
  return records(text, TRANSITION_MARKER).filter(row => row.pid === pid).map(row => parse(row.payload))
    .filter(row => row?.schemaVersion === 1 && Number.isSafeInteger(row.sequence) && row.sequence > 0)
    .map(row => {
      const entry = chunks.get(row.sequence);
      const frameReport = !entry || entry.inconsistent || entry.parts.size !== entry.count ? undefined :
        parse(Array.from({ length: entry.count }, (_, index) => entry.parts.get(index)).join(''));
      if (frameReport?.sequence !== row.sequence || !Array.isArray(frameReport.frames)) return { ...row, frames: [] };
      return { ...row, frames: frameReport.frames, launchGeometry: frameReport.launchGeometry, sourceActorId: frameReport.sourceActorId };
    }).sort((a, b) => a.sequence - b.sequence);
}

export async function chapterFilmstripSample(expectations, watermark, read) {
  if (!expectations.some(expected => expected.kind === 'chapter')) return undefined;
  const sample = await read(expectations, watermark);
  if (!sample) throw Error('等待跨章原生逐帧回执超时，未导出稳态布局');
  return sample;
}

export function matchingTransitions(reports, afterSequence, expected, early) {
  const matches = reports.filter(row => row.sequence > afterSequence &&
    (expected.kind === undefined || expected.kind === row.kind) &&
    (expected.action === undefined || expected.action === row.action) &&
    (expected.subject === undefined || expected.subject === row.subject) &&
    (expected.route === undefined || expected.route === row.route));
  if (!early) return matches;
  // A long tree export can rotate earlier reports out of hilog. Never accept a later turn in their place.
  const retained = matchingTransitions(early.reports, afterSequence, expected);
  for (const first of retained) {
    const repeat = matches.find(row => row.sequence === first.sequence);
    if (!repeat) matches.push(first);
    else if (first.status !== repeat.status) throw Error('同一转场的原生回执状态发生变化');
  }
  return matches.sort((a, b) => a.sequence - b.sequence);
}

export function firstChapterAdvanceProblem(reports, fromChapterIndex) {
  if (fromChapterIndex === undefined) return '';
  const frames = reports[0]?.frames;
  const shows = (frame, index) => frame?.nodes?.some(node =>
    node.visible === true && node.bodyVisible === true && node.chapterIndex === index);
  if (shows(frames?.[0], fromChapterIndex) && shows(frames?.at(-1), fromChapterIndex + 1)) return '';
  return '首次自动切章未从指定章节推进到下一章正文';
}

export function transitionReceiptProblem(receipt, requiredRules, motion) {
  if (receipt.status !== 'measured' || !Array.isArray(receipt.missing) || receipt.missing.length ||
    !Array.isArray(receipt.violations) || receipt.violations.length) return '原生逐帧回执存在违规或缺失';
  if (!Array.isArray(receipt.frames) || receipt.frames.length < 2 || receipt.frames.length !== receipt.frameCount) return '逐帧分片不完整';
  if (receipt.frames.some((frame, index) => !Number.isFinite(frame?.atMs) || frame.atMs < 0 ||
    !Array.isArray(frame.nodes) || !Array.isArray(frame.unreadableIds) ||
    (index > 0 && frame.atMs < receipt.frames[index - 1].atMs))) return '逐帧样本格式或采样顺序无效';
  if (!Array.isArray(receipt.observedRules) || requiredRules.some(rule => !receipt.observedRules.includes(rule))) {
    return '逐帧回执未观察到要求的 T 规则';
  }
  if (requiredRules.includes('T3') && receipt.subject === 'reader-session-launch') {
    if (typeof motion?.expected !== 'boolean' || motion.before !== motion.expected || motion.after !== motion.expected ||
        receipt.staticMotion !== motion.expected) {
      return '胶囊逐帧回执的动效模式与检查点环境不符';
    }
    if (motion.expected) return '';
    const { launchGeometry, sourceActorId } = receipt;
    if (typeof sourceActorId !== 'string' || sourceActorId.length === 0 ||
        !validLaunchBounds(launchGeometry?.source) || !validLaunchBounds(launchGeometry?.dot)) {
      return '逐帧回执缺少胶囊的起点和圆点几何';
    }
    const proof = evaluateTransitionInvariants({
      kind: 'launch', action: receipt.action, subject: receipt.subject, scope: receipt.subject,
      nodes: readerTransitionLaunchNodes(sourceActorId), launchGeometry,
    }, receipt.frames);
    if (proof.missing.length || proof.violations.length) {
      return '逐帧回执未验证胶囊从播放控件缩移并在圆点展开';
    }
  }
  return '';
}

function validLaunchBounds(bounds) {
  return bounds !== undefined && bounds !== null &&
    [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) && bounds.width > 0 && bounds.height > 0;
}

function reportHasViolations(report) {
  return (Array.isArray(report?.violations) && report.violations.length > 0) ||
    (typeof report?.violationCount === 'number' && report.violationCount > 0) ||
    report?.violationsTruncated === true;
}

function reportHasMissing(report) {
  return (Array.isArray(report?.missing) && report.missing.length > 0) ||
    (typeof report?.missingCount === 'number' && report.missingCount > 0) ||
    report?.missingTruncated === true;
}

export function isCleanMeasuredLayoutReport(report) {
  return report?.status === 'measured' &&
    report?.frameScanTruncated !== true &&
    Array.isArray(report?.violations) && !reportHasViolations(report) &&
    Array.isArray(report?.missing) && !reportHasMissing(report) &&
    report?.nativeAudit?.complete === true;
}

export function layoutReceiptProblem(receipt, outcome) {
  if (receipt?.frameScanTruncated === true) return '原生树扫描被截断，未完成全量审计';
  if (receipt?.status !== 'measured' || !Array.isArray(receipt.violations) || reportHasViolations(receipt) ||
    !Array.isArray(receipt.missing) || reportHasMissing(receipt)) return '原生布局回执存在违规或缺失';
  const rules = outcome.requiredRules ?? [];
  if (!Array.isArray(receipt.observedRules) || rules.some(rule => !receipt.observedRules.includes(rule))) return '缺少要求的 R 规则';
  if (rules.includes('R13') && receipt.nativeAudit?.complete !== true) return '缺少已完成的原生树扫描';
  const features = outcome.features ?? [];
  if (features.length && (!Array.isArray(receipt.features) ||
    features.some(id => !receipt.features.some(feature => feature.id === id && feature.state === 'pass')))) {
    return '缺少要求的原生功能强断言';
  }
  return '';
}

export function observedLayoutFeaturesProblem(reports, requiredFeatures = []) {
  if (!requiredFeatures.length) return '';
  for (const report of reports ?? []) {
    if (reportHasViolations(report) || reportHasMissing(report) ||
      (Array.isArray(report?.features) &&
        report.features.some(feature => requiredFeatures.includes(feature.id) && feature.state === 'fail'))) {
      return '过程原生布局回执存在违规或缺失';
    }
  }
  for (const id of requiredFeatures) {
    const witnessed = (reports ?? []).some(report => isCleanMeasuredLayoutReport(report) &&
      Array.isArray(report?.features) &&
      report.features.some(feature => feature.id === id && feature.state === 'pass'));
    if (!witnessed) return `过程原生功能断言未在当前步骤帧中观测到: ${id}`;
  }
  return '';
}

export function sizeBudgetReceiptProblem(audit, budget, { fontScale, expectedFontScale, density, hasScreenCapture = false }) {
  if (audit.status === 'FAIL') {
    return `尺寸预算违规: ${audit.violations.map(violation => `${violation.label}(${violation.actual})`).join('; ')}`;
  }
  if (!budget) return '';
  if (!Number.isFinite(fontScale) || fontScale <= 0 || !Number.isFinite(density) || density <= 0) {
    return 'R12 尺寸预算缺少原生字号或窗口密度';
  }
  if (!fontScaleMatches(expectedFontScale, fontScale)) {
    return `R12 采样字号 ${fontScale}x 与矩阵要求的 ${expectedFontScale}x 不符`;
  }
  const largeFont = fontScale >= 1.6 - FONT_SCALE_TOLERANCE && fontScale <= 2 + FONT_SCALE_TOLERANCE;
  const required = largeFont && budget.largeFont ? [...budget.required, budget.largeFont] : budget.required;
  const missing = required.filter(rule => !audit.checks.some(check => check.id === rule && check.passed === true));
  const pending = Array.isArray(audit.pendingRules) ? audit.pendingRules : [];
  const onlyStrokePending = audit.status === 'UNSUPPORTED' && missing.length === 0 && hasScreenCapture === true &&
    pending.length > 0 && pending.every(rule => typeof rule === 'string' && rule.endsWith('.stroke') &&
      required.includes(rule.slice(0, -'.stroke'.length)));
  if ((audit.status === 'UNSUPPORTED' && !onlyStrokePending) || missing.length) {
    return `缺少通过的 R12 尺寸预算测量（${missing.join('、') || pending.join('、') || required.join('、')}）`;
  }
  return '';
}
