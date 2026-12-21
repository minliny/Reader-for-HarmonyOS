import { nativeBounds } from '../../tools/lib/native-ui-evidence.mjs';
import { readerIsExpandedWidth } from '../../foundation-contracts/src/main/ets/contracts/ReaderWidthClass.ts';

const SHELF_NOVEL = 'ReaderShelfNovel';
const NEW_NOVEL = 'ReaderNewNovel';
const COMIC = 'ReaderComic';
const LOCAL_TXT = 'Reader Phase 1 公共长目录';
const NO_MATCH = 'ReaderNoMatchKeyword99999';
const FIRST_REMOTE_CHAPTER = '第一章 启程';
const SECOND_REMOTE_CHAPTER = '第二章 校验';
const SECOND_LOCAL_CHAPTER = '第二章 测试编号 02';
const THIRD_LOCAL_CHAPTER = '第三章 测试编号 03';
const READING_TOP_BAR_EDGE_SIZE_VP = 44;

const id = id => ({ id });
const text = text => ({ text });
const scrollingTitle = (title, type) => ({ type: 'Text', text: title, within: { type } });
const action = label => ({ label, enabled: 'true', type: 'Button' });
const tab = route => ({ id: `reader-main-tab-${route}`, enabled: 'true' });
const searchField = id('reader-book-search-input');
const searchEntry = id('reader-bookshelf-search-entry');
const discoverRefresh = id('reader-discover-refresh');
const searchSubmit = id('reader-bookshelf-search-submit');
const shelfMore = { id: /^bookshelf-back:\d+:\d+$/, enabled: 'true' };
const shelfMoreSheet = id('reader-bookshelf-more-sheet');
const shelfViewport = id(/^reader\.bookshelf\.viewport:\d+$/u);
const viewCover = id('reader-bookshelf-view-cover');
const viewList = id('reader-bookshelf-view-list');
const shelfFilterToggle = id('reader-bookshelf-filter-toggle');
const shelfFilterLocal = id('reader-bookshelf-filter-source-local');
const shelfFilterAll = id('reader-bookshelf-filter-source-all');
const downloadManagement = { id: /^reader-bookshelf-more-action-.*::downloads$/, enabled: 'true' };
const readingStage = id('reader-reading-stage');
const readerDirectory = id('reader-control-entry-directory');
const readerDirectoryContent = id('reader-control-module-directory');
const readerChapterList = { type: 'List', within: readerDirectoryContent };
const nativeReadingSheet = id('reader-control-native-direct-sheet');
const nativeDirectoryDock = id('reader-control-directory-native-dock');
const switchSource = { id: /^reader-source-trigger:.*"detail-source"\]$/, enabled: 'true' };
const sourceA = id(/^reader-source-trigger:.*novel-a\.reader-journeys\.invalid.*"detail-source"\]$/);
const sourceB = id(/^reader-source-trigger:.*novel-b\.reader-journeys\.invalid.*"detail-source"\]$/);
const currentSourceName = name => ({ type: 'Text', text: name, within: { type: 'Scroll' } });
const unavailableSourceName = currentSourceName(/^(书源名称暂不可用|书源未知)$/);
const switchClose = { id: /^reader-source-close:/, enabled: 'true' };
const switchDrawer = { id: /^reader-source-drawer:\d+:\d+:0$/u, nearestContaining: switchClose };
const switchCandidateList = { type: 'List', within: switchDrawer };
const switchCandidateB = {
  type: 'Row', label: /^(ReaderNovelB|https:\/\/novel-b\.reader-journeys\.invalid)(?:[,，]|$)/u,
  enabled: 'true', clickable: 'true', within: [switchDrawer, { type: 'List' }],
};
const addBook = { id: 'reader-detail-shelf-action:加入书架', enabled: 'true' };
const removeBook = { id: 'reader-detail-shelf-action:移除书架', enabled: 'true' };
const readBook = { id: 'reader-detail-primary-action', enabled: 'true' };
const shelfRowNovelMore = { id: /^reader-shelf-book-action:.*ReaderShelfNovel",true\]$/, enabled: 'true' };
const shelfRowLocalMore = { id: /^reader-shelf-book-action:.*,"local",.*true\]$/, enabled: 'true' };
const shelfRowLocalCard = { id: /^reader-shelf-book-action:.*,"local",.*false\]$/, enabled: 'true' };
const localContinueCard = id(/^reader\.bookshelf\.continue-card:\d+:\["local",/);
const localShelfProgress = within => ({ type: 'Text', text: /^(?:进度未知|(?:<1|\d+)%)$/, within });
const bookActions = id('reader-bookshelf-book-action-sheet');
const bookInfo = { id: /^reader-bookshelf-book-action-.*::book-info$/, enabled: 'true', within: bookActions };
const activePage = { id: /^reader-page-slot-[ab]$/, enabled: 'true' };
const enabled = id => ({ id, enabled: 'true' });
const rowToggle = (title, within) => ({ type: 'Toggle', enabled: 'true', within: within ? [within, { type: 'Row', nearestContaining: text(title) }] : { type: 'Row', nearestContaining: text(title) } });
const label = label => ({ label, enabled: 'true', clickable: 'true' });
const selected = selector => ({ ...selector, selected: 'true' });
const stageMode = mode => id('reader-reading-interaction-host-' + mode);
const entry = name => enabled('reader-control-entry-' + name);
const moduleId = name => id('reader-control-module-' + name);
const transport = (service, kind, active = true) => ({ id: `reader-control-${service}-transport-${kind}`, enabled: String(active) });
const close = label('关闭');
const appearance = moduleId('appearance');
const appearanceFontGrid = id('reader-control-font-grid');
const readerSettings = moduleId('settings');
const homeModule = moduleId('home');
const controlBudget = {
  home: {
    all: [homeModule, id('reader-control-motion-shell'), id('reader-control-island-grabber'),
      { ...id('reader-control-chapter-progress-card'), within: homeModule }],
    none: [id('reader-control-quick-content-surface'), id('reader-control-full-content-surface')],
    requiredRules: ['R12', 'R13', 'R14'],
    features: ['reader-control-quick-home'],
    r12Budget: { required: ['readerControl.homeLayering'], largeFont: 'readerControl.controlFontBudget' },
    screenCapture: true,
  },
  secondary: {
    requiredRules: ['R12', 'R13'],
    r12Budget: { required: ['readerControl.secondaryLayering', 'readerControl.quickToDockDeadGap', 'readerControl.quickContentGroup'] },
    screenCapture: true,
  },
};
const bookshelfHome = { route: 'bookshelf', all: [searchEntry], modalOpen: false };
const bookshelfReady = { ...bookshelfHome, all: [...bookshelfHome.all, text(LOCAL_TXT)] };
const settingsHome = { route: 'settings', all: [text('设置'), tab('settings')] };
const settingsScroll = { type: 'Scroll' };
const general = enabled('reader-settings-general');
const steadyReader = mode => ({ route: 'reading', all: [readingStage, stageMode(mode)], modalOpen: false });
const surface = subject => ({ kind: 'surface', action: 'mount', subject, rules: ['T1'] });
const routeMotion = (action, subject) => ({ kind: 'route', action, subject, rules: ['T2'] });
const chapterAdvance = subject => ({ kind: 'chapter', action: 'advance', subject, rules: ['T4'] });
const launch = action => ({ kind: 'launch', action, subject: 'reader-session-launch', rules: ['T3'] });
const launchHandoff = action => ({ kind: 'launch', action, subject: 'reader-session-launch-handoff', rules: ['T3'] });

export async function applyVmJourneyProfile(ui) {
  const requiredRules = ['R12', 'R13'];
  await ui.wait('确认公开夹具已启动并原生扫描书架', { ...bookshelfHome, requiredRules });
  const localOffscreen = !ui.has(text(LOCAL_TXT));
  await revealShelfItem(ui, text(LOCAL_TXT));
  await ui.wait('从原生书架核对本地公开 TXT', { ...bookshelfReady, requiredRules });
  if (localOffscreen) await restoreShelfToolbar(ui);
  const { scheme, material, motion } = ui.profile;
  if (scheme || material || motion) {
    await ui.tap('访问旅程环境设置', tab('settings'), settingsHome);
    await reveal(ui, general, settingsScroll, '设置首页', 'down');
    await ui.tap('打开通用设置', general, { route: 'settings', all: [text('App 主题')] });
    if (scheme && scheme !== ui.scheme()) {
      const themeOption = label(scheme === 'night' ? '深色' : '浅色');
      await ui.tap('设置并回读应用主题', themeOption, { route: 'settings', all: [selected(themeOption)], scheme });
    }
    if (material) {
      const nativeToggle = rowToggle('系统原生外观');
      const nativeEnabled = { type: nativeToggle.type, within: nativeToggle.within, checked: 'true' };
      if (!ui.has(nativeEnabled)) {
        await ui.wait('等待系统原生外观可操作', { route: 'settings', all: [nativeToggle] });
        if (!ui.has(nativeEnabled)) {
          await ui.tap('开启系统原生外观', nativeToggle, { route: 'settings', all: [nativeEnabled] });
        }
      }
      const renderMode = material === 'native' ? 'quality' : 'performance';
      const renderAction = action('渲染模式');
      await ui.wait('等待渲染模式可操作', { route: 'settings', all: [renderAction] });
      if (ui.environment()?.materialPolicy !== renderMode) {
        const renderStatus = text(renderMode === 'quality' ? /^效果优先（/ : /^性能优先（/);
        await ui.tap('设置并回读渲染模式', renderAction, { route: 'settings', all: [renderStatus], materialPolicy: renderMode });
      }
    }
    if (motion && ui.environment()?.reducedMotion !== (motion === 'reduced')) {
      const toggle = rowToggle('减少动态效果');
      if (!ui.has(toggle)) ui.block('系统减弱动效生效或当前窗口未暴露可操作的减弱动效开关');
      await ui.tap('设置并回读减弱动效', toggle, { route: 'settings', reducedMotion: motion === 'reduced' });
    }
    await ui.key('从通用设置返回设置首页', 'Back', settingsHome);
    await ui.tap('结束环境配置并返回书架', tab('bookshelf'), bookshelfHome);
  }
  ui.assertProfile();
}

async function reveal(ui, selector, scroll, name, directions = 'up',
  { baseSwipes = 4, isRevealed = target => ui.has(target), ...swipeOptions } = {}) {
  const targets = [selector].flat();
  const found = () => targets.every(isRevealed);
  if (found()) return true;
  const budget = Math.ceil(baseSwipes * Math.max(1, ui.environment()?.fontScale ?? 1));
  let limit = budget;
  for (const direction of [directions].flat()) {
    const attempts = limit;
    limit = budget;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const before = ui.scrollPosition(scroll);
      await ui.swipe(`滚动${name}定位目标（${attempt + 1}）`, scroll, direction, { all: [scroll] }, swipeOptions);
      if (found()) return true;
      if (before !== undefined && ui.scrollPosition(scroll) === before) break;
      // A reverse scan must traverse the distance already covered before looking farther.
      limit += 1;
    }
  }
  return false;
}

const playbackScroll = name => ({ ...moduleId(name), type: 'Scroll' });

async function revealPlayback(ui, scroll, targets, name, directions = ['up', 'down']) {
  const fixed = ui.checkFixedControls();
  const whole = frame => frame && frame.visible.every((edge, i) => edge === frame.natural[i]);
  const ready = () => {
    fixed();
    return whole(ui.layoutFrame(...targets)) && targets.every(target => whole(ui.layoutFrame(target)));
  };
  const first = ui.layoutFrame(...targets);
  if (!await reveal(ui, targets[0], scroll, name, directions, {
    isRevealed: ready, avoid: { type: 'Slider', within: scroll },
  })) throw Error(`${name}无法完整滚入控制栏可见范围`);
  ui.note(`${name}完整可见且控制栏轮廓与导航稳定`, { first, final: ui.layoutFrame(...targets) });
}

async function revealPlaybackTimerRow(ui, scroll, timer, more) {
  const actions = [timer, more].map(key => ({
    ...enabled(key), type: 'Button', clickable: 'true', hitTestBehavior: 'HitTestMode.Default', within: scroll,
  }));
  await revealPlayback(ui, scroll, actions, '定时与更多', 'up');
}

const sourceCheckReport = id('reader-source-v9-check-sheet');
const closeSourceCheck = { type: 'Button', id: 'reader-source-v9-check-close', clickable: 'true', within: sourceCheckReport };
const sourceCheckAction = label => ({
  ...action(label), id: 'reader-source-v9-check-run', within: sourceCheckReport,
});

export async function checkPublicSourceReport(ui, description, sourceName) {
  const start = sourceCheckAction('开始检测');
  const repeat = sourceCheckAction('重新检测');
  const reportLayout = { route: 'source', modalOpen: true, requiredRules: ['R9', 'R10'], screenCapture: true };
  if (ui.keyboardVisible()) {
    await ui.key('收起报告中仍可见的系统键盘', 'Back', {
      ...reportLayout, all: [sourceCheckReport, start], keyboardVisible: false,
    });
  }
  await ui.tap(description, start, {
    ...reportLayout,
    all: [sourceCheckReport, { ...text(sourceName), within: sourceCheckReport },
      { ...text('失败 · 网络请求失败'), within: sourceCheckReport },
      { ...text(/^建议：/u), within: sourceCheckReport },
      { label: /^展开技术细节 \(\d+\)$/u, type: 'Button', within: sourceCheckReport }],
    none: [
      start,
      { ...text('fail · network'), within: sourceCheckReport },
      { ...text(/PUBLIC_FIXTURE_NETWORK_DISABLED$/u), within: sourceCheckReport },
    ],
  });
  const sheetScroll = { type: 'Scroll', within: id(/^reader-layout-overlay:bottom-sheet:\d+$/u) };
  if (!ui.has(repeat) && ui.has(sheetScroll)) {
    await reveal(ui, repeat, sheetScroll, '检测报告操作区', 'up', { avoid: { type: 'List', within: sourceCheckReport } });
  }
  await ui.wait('核对检测报告的重新检测操作可用', {
    ...reportLayout, all: [sourceCheckReport, repeat], none: [start],
  });
}

function revealShelfItem(ui, selector, name = '书架列表') {
  // The seeded novel can move behind the tall discovery cards after a source switch.
  return reveal(ui, selector, shelfViewport, name, ['up', 'down'], { baseSwipes: 7 });
}

function restoreShelfToolbar(ui) {
  return ui.tap('返回书架顶部以恢复工具栏', tab('bookshelf'), {
    ...bookshelfHome, all: [...bookshelfHome.all, viewCover],
  });
}

const BUILT_IN_FONT_SLOTS = ['system', 'serif', 'sans', 'kai', 'fangSong', 'mono', 'sourceHanSerif', 'lxgwWenKai'];
const fontCard = slot => ({ id: `reader-control-font-${slot}`, within: [appearance, appearanceFontGrid] });
const draggableFontCard = slot => ({ ...fontCard(slot), type: 'Button', enabled: 'true', clickable: 'true' });

export function fontReorderPair(viewportBounds, cards, requiredPair) {
  const viewport = nativeBounds(viewportBounds);
  if (!viewport) return undefined;
  const placed = cards.map(card => ({ ...card, frame: nativeBounds(card.origBounds), visible: nativeBounds(card.bounds) }))
    .filter(card => card.frame && card.visible)
    .sort((a, b) => a.frame[1] - b.frame[1] || a.frame[0] - b.frame[0]);
  const fullyVisible = ({ frame, visible }) => frame.every((edge, index) => edge === visible[index]) &&
    frame[2] > frame[0] && frame[3] > frame[1] &&
    frame[0] >= viewport[0] && frame[1] >= viewport[1] && frame[2] <= viewport[2] && frame[3] <= viewport[3];

  for (let index = 1; index < placed.length; index += 1) {
    const left = placed[index - 1];
    const right = placed[index];
    if (left.frame[1] !== right.frame[1] || left.frame[3] !== right.frame[3] || left.frame[2] > right.frame[0]) continue;
    if (!left.canDrag || !right.canDrag || !fullyVisible(left) || !fullyVisible(right)) continue;
    if (requiredPair && (!requiredPair.includes(left.slot) || !requiredPair.includes(right.slot))) continue;
    return [left.slot, right.slot];
  }
  return undefined;
}

/** Check clipped native frames and the leading/trailing space reserved for the actions. */
export function readerTopBarEdgesAligned({ back, more, leading, trailing, density }) {
  if (!back || !more || !leading || !trailing || !Number.isFinite(density) || density <= 0) return false;
  const edgePx = READING_TOP_BAR_EDGE_SIZE_VP * density;
  const near = (left, right) => Math.abs(left - right) <= 1;
  const width = frame => frame[2] - frame[0];
  const height = frame => frame[3] - frame[1];
  return [back, more].every(frame => near(width(frame), edgePx) && near(height(frame), edgePx)) &&
    back[2] <= more[0] && near(back[1], more[1]) && near(back[3], more[3]) &&
    width(leading) >= width(back) - 1 && width(trailing) >= width(more) - 1;
}

async function revealFontReorderPair(ui, requiredPair) {
  for (let attempt = 0; attempt <= 4; attempt += 1) {
    const cards = [...BUILT_IN_FONT_SLOTS, 'custom', 'import'].map(slot => ({
      slot, bounds: ui.value(fontCard(slot), 'bounds'), origBounds: ui.value(fontCard(slot), 'origBounds'),
      canDrag: BUILT_IN_FONT_SLOTS.includes(slot) && ui.has(draggableFontCard(slot)),
    }));
    const pair = fontReorderPair(ui.value(appearance, 'bounds'), cards, requiredPair);
    if (pair) return pair;
    if (attempt < 4) {
      await ui.swipe(`滚动字体列表，定位完整相邻的内置字体卡片（${attempt + 1}）`, appearance, 'up', {
        route: 'reading', all: [appearance], modalOpen: true,
      });
    }
  }
  throw Error(requiredPair ? `重开外观后未找到原先两张完整相邻的字体卡片（${requiredPair.join('、')}）` :
    '当前原生字体视口未找到两张完整相邻的可操作内置字体卡片');
}

async function controls(ui, name, verifyBudget = false) {
  const home = verifyBudget ? controlBudget.home : {};
  await ui.tap('从正文打开阅读控制', readingStage, { route: 'reading', ...home, all: [entry(name), ...(home.all ?? [])] });
  const target = verifyBudget
    ? { ...moduleId(name), within: id(/^reader-control-(?:content-host|direct-sheet-content-host)$/) }
    : moduleId(name);
  await ui.tap(`打开阅读控制模块 ${name}`, entry(name), {
    route: 'reading', all: [target], modalOpen: true, ...(verifyBudget ? controlBudget.secondary : {}),
  });
  if (verifyBudget && typeof ui.externalCoverage === 'function') {
    ui.externalCoverage('控制栏描边和层叠的视觉复核', '稳态截图与原生几何检查均已采集，描边的实际像素需复核截图');
  }
}

const continuousBody = { ...stageMode('continuous'), type: 'List', enabled: 'true' };
function nativeReadingMode(mode) {
  const state = steadyReader(mode);
  return mode === 'continuous' ? { ...state, all: [...state.all, continuousBody], none: [activePage] } :
    { ...state, all: [...state.all, activePage], none: [continuousBody] };
}

async function setReadingMode(ui, mode, originalTurnOption) {
  await controls(ui, 'settings');
  const option = { ...enabled(originalTurnOption ??
    `reader-control-settings-pageTurn-${mode === 'continuous' ? 'scroll' : 'cover'}`), within: readerSettings };
  const current = { id: /^reader-control-settings-pageTurn-[A-Za-z-]+$/u,
    selected: 'true', enabled: 'true', within: readerSettings };
  await reveal(ui, option, readerSettings, '阅读设置');
  await ui.wait('读回当前翻页选项', { route: 'reading', all: [current, option] });
  const previous = ui.value(current, 'id');
  if (!previous) ui.block('无法从原生树唯一读取当前翻页选项');
  if (!ui.has(selected(option))) {
    await ui.tap(`设置并回读阅读方式 ${mode}`, option, { route: 'reading', all: [selected(option)] });
  }
  await ui.key('关闭阅读设置模块', 'Back', { route: 'reading', all: [entry('settings')] });
  await ui.key('关闭阅读控制，确认原生正文阅读方式', 'Back', nativeReadingMode(mode));
  ui.observedReadingMode(mode);
  return previous;
}

async function ensureReadingMode(ui, mode = ui.profile.readingMode ?? 'paged') {
  const outcome = nativeReadingMode(mode);
  if (!outcome.all.every(target => ui.has(target)) || outcome.none.some(target => ui.has(target))) {
    await setReadingMode(ui, mode);
    return mode;
  }
  await ui.wait(`核对原生正文阅读方式 ${mode}`, outcome);
  ui.observedReadingMode(mode);
  return mode;
}

async function openLocalReader(ui) {
  await openLocalDetail(ui);
  await ui.tap('从本地详情进入正文', readBook, { route: 'reading', all: [readingStage], modalOpen: false });
  return ensureReadingMode(ui);
}

async function openReadingDirectory(ui, baseSwipes = 6) {
  await controls(ui, 'directory');
  const anchors = [chapterRow(SECOND_LOCAL_CHAPTER), chapterRow(THIRD_LOCAL_CHAPTER)];
  await reveal(ui, anchors, readerChapterList, '目录列表', ['up', 'down'], { baseSwipes });
  await ui.wait('确认目录显示真实公开章节', { route: 'reading', all: anchors });
}

const chapterRow = title => ({ text: title, within: [readerDirectoryContent, { type: 'ListItem' }] });
const controlTopBar = id('reader-control-motion-topbar');
const controlTitle = title => ({ text: title, within: controlTopBar });

export function readingListTailFits(visible, original, viewport, dock) {
  if (!visible || !original || !viewport || !dock ||
    visible.some((edge, index) => edge !== original[index])) return false;
  return visible[0] >= viewport[0] && visible[1] >= viewport[1] &&
    visible[2] <= viewport[2] && visible[3] <= viewport[3] && visible[3] <= dock[1];
}

async function verifyNativeReadingSheets(ui) {
  const environment = ui.environment();
  if (environment?.nativeChrome !== true || environment.material !== 'native' ||
    readerIsExpandedWidth(environment.widthVp)) return;
  const lastTitle = '第三十二章 测试编号 32';
  const lastChapter = chapterRow(lastTitle);
  const bottomAction = { id: 'reader-control-directory-to-bottom', type: 'Button',
    enabled: 'true', clickable: 'true', within: nativeDirectoryDock };
  await controls(ui, 'directory');
  await ui.wait('确认目录由原生底部抽屉呈现', {
    route: 'reading', all: [nativeReadingSheet, nativeDirectoryDock, bottomAction], modalOpen: true,
  });
  await ui.tap('定位目录末行并检查操作栏避让', bottomAction, {
    route: 'reading', all: [lastChapter, nativeDirectoryDock], modalOpen: true, screenCapture: true,
  });
  if (!readingListTailFits(ui.visibleFrame(lastChapter), nativeBounds(ui.value(lastChapter, 'origBounds')),
    ui.visibleFrame(readerChapterList), ui.visibleFrame(nativeDirectoryDock))) {
    throw Error('目录末行文本被视口裁切或被底部操作栏覆盖');
  }
  await jumpToLocalChapter(ui, lastTitle);
  await controls(ui, 'search');
  await ui.wait('确认正文搜索由同一个原生抽屉呈现', {
    route: 'reading', all: [nativeReadingSheet,
      { id: 'reader-control-search-field', within: nativeReadingSheet }], modalOpen: true, screenCapture: true,
  });
  await ui.key('系统返回关闭正文搜索，恢复阅读主控', 'Back', {
    route: 'reading', all: [entry('replace')], none: [nativeReadingSheet, moduleId('search')],
  });
  await ui.tap('打开替换规则并确认原生抽屉内容', entry('replace'), {
    route: 'reading', all: [nativeReadingSheet, { ...moduleId('replace'), within: nativeReadingSheet }],
    modalOpen: true, screenCapture: true,
  });
  await ui.tap('通过原生抽屉关闭按钮返回阅读主控', { id: 'reader-control-collapse', within: nativeReadingSheet }, {
    route: 'reading', all: [entry('replace')], none: [nativeReadingSheet, moduleId('replace')],
  });
  await ui.key('收起恢复后的阅读主控', 'Back', {
    route: 'reading', all: [readingStage], none: [entry('replace')], modalOpen: false,
  });
}

async function jumpToLocalChapter(ui, target) {
  const chapter = /测试编号 (\d+)$/u.exec(target)?.[1];
  await ui.tap(`选择目录锚点 ${target}`, chapterRow(target), {
    route: 'reading', all: [readingStage, { type: 'Text', text: target, within: readingStage },
      { type: 'Text', text: new RegExp(`第 ${chapter} 个检查位置`, 'u'), within: readingStage }],
    none: [readerDirectoryContent, controlTopBar], modalOpen: false,
    transition: chapterAdvance('reader-chapter-local'), filmstrip: true,
  });
}

async function verifyOnlineDirectoryTarget(ui) {
  await search(ui, SHELF_NOVEL, true);
  await ui.tap('打开公开在线书详情', searchRow(SHELF_NOVEL), {
    route: 'detail', all: [readBook, text(SHELF_NOVEL)],
  });
  await ui.tap('进入在线正文', readBook, { route: 'reading', all: [readingStage], modalOpen: false });
  await ensureReadingMode(ui);
  await controls(ui, 'directory');
  const tree = { ...id('reader-control-directory-tree'), within: readerDirectoryContent };
  const treeRow = title => ({ text: title, within: [tree, { type: 'ListItem' }] });
  await ui.wait('在线目录已通过树视图加载两个章节', {
    route: 'reading', all: [tree, treeRow(FIRST_REMOTE_CHAPTER), treeRow(SECOND_REMOTE_CHAPTER)], modalOpen: true,
  });
  const chapter = ui.has(controlTitle(SECOND_REMOTE_CHAPTER)) ? 1 : 2;
  const target = chapter === 1 ? FIRST_REMOTE_CHAPTER : SECOND_REMOTE_CHAPTER;
  await ui.tap(`点击在线目录树章节 ${target} 并核对唯一正文`, treeRow(target), {
    route: 'reading', all: [readingStage, { ...text(target), within: readingStage },
      { type: 'Text', text: new RegExp(`在线正文校验编号 ${chapter}`, 'u'), within: readingStage }],
    none: [tree, readerDirectoryContent, controlTopBar], modalOpen: false, screenCapture: true,
  });
  await ui.key('退出在线正文并回到详情', 'Back', { route: 'detail', all: [readBook, text(SHELF_NOVEL)] });
}

async function openSettings(ui) {
  await ui.tap('打开设置首页', tab('settings'), settingsHome);
}

async function openLicenses(ui) {
  const about = action('关于 Reader');
  const licenses = action('查看开源许可与声明');
  const notices = action('第三方组件声明');
  const clearOfBottomTabs = target => {
    const bounds = ui.visibleFrame(target);
    const original = nativeBounds(ui.value(target, 'origBounds'));
    if (!bounds || !original || bounds.some((edge, index) => edge !== original[index])) return false;
    const tabs = ui.visibleFrame({ type: 'Tabs' });
    const centerX = Math.round((bounds[0] + bounds[2]) / 2);
    const centerY = Math.round((bounds[1] + bounds[3]) / 2);
    return !tabs || centerX < tabs[0] || centerX > tabs[2] || centerY < tabs[1] || centerY > tabs[3];
  };
  const reachable = await reveal(ui, about, settingsScroll, '设置首页', 'up', { isRevealed: clearOfBottomTabs });
  if (!reachable) throw Error('无法在底栏外定位关于 Reader 的可点击行');
  await ui.tap('从其他组进入关于 Reader', about, { route: 'settings', all: [licenses] });
  await ui.tap('从关于页打开开源许可', licenses, {
    route: 'settings', all: [text('开源许可与声明'), notices], transition: routeMotion('push', 'settings-licenses'), filmstrip: true,
  });
  await ui.tap('打开已打包的第三方组件声明', notices, {
    route: 'settings', all: [text(/^Reader: notices for the crypto \/ EPUB structural-parser reuse slice\./u)],
    none: [text('许可文件暂时无法读取')], screenCapture: true,
  });
  await ui.key('从声明正文返回许可列表', 'Back', { route: 'settings', all: [notices, text('许可文件')] });
  await ui.key('从开源许可返回关于页并验证 pop', 'Back', {
    route: 'settings', all: [licenses], none: [text('开源许可与声明')], transition: routeMotion('pop', 'settings-licenses'), filmstrip: true,
  });
  await ui.key('从关于页返回四组设置', 'Back', settingsHome);
}

const capsuleToggle = running => ({
  ...enabled('reader-session-launch-toggle'), type: 'Button', clickable: 'true', selected: String(running),
});
const capsuleState = (service, running) => {
  const toggle = capsuleToggle(running);
  return [toggle, { ...text(service), within: toggle }, {
    id: `reader-session-capsule-state-${running ? 'playing' : 'paused'}`, type: 'SymbolGlyph', within: toggle,
  }];
};

async function togglePlayback(ui, serviceLabel, mode) {
  const state = steadyReader(mode);
  await ui.tap(`暂停${serviceLabel}`, capsuleToggle(true), {
    ...state, all: [...state.all, ...capsuleState(serviceLabel, false)], none: [capsuleToggle(true)],
  });
  await ui.tap(`继续${serviceLabel}`, capsuleToggle(false), {
    ...state, all: [...state.all, ...capsuleState(serviceLabel, true)], none: [capsuleToggle(false)],
  });
}

function waitAutoPageCountdown(ui, mode, seconds, description) {
  const state = steadyReader(mode);
  return ui.wait(description, {
    ...state, all: [...state.all, ...capsuleState('自动翻页', true),
      { type: 'Text', text: String(seconds), within: [capsuleToggle(true), id('reader-session-launch-leading-icon')] }],
  });
}

async function returnFromPlaybackCapsule(ui, mode, service, serviceLabel, toggle) {
  await ui.tap(`从正文收回${serviceLabel}胶囊并核对播放区交接`, stageMode(mode), {
    route: 'reading', all: [moduleId(service), toggle], none: [id('reader-session-launch-toggle')],
    modalOpen: true, transition: launchHandoff(service), filmstrip: true,
  });
}

function searchRow(title) {
  return { id: new RegExp(`^reader-search-result:.*${title.toLowerCase()}`), enabled: 'true' };
}

async function coldShelf(ui) {
  await revealShelfItem(ui, text(LOCAL_TXT));
  await ui.wait('核对冷启动后本地书架条目存在', bookshelfReady);
  await revealShelfItem(ui, text(SHELF_NOVEL));
  await ui.wait('核对冷启动后在线书架条目存在', {
    route: 'bookshelf', all: [searchEntry, text(SHELF_NOVEL)], modalOpen: false,
  });
  await restoreShelfToolbar(ui);
}

async function search(ui, title, inBookshelf, screenCapture = false) {
  await ui.tap('打开书架搜索', searchEntry, { route: 'search', all: [searchField] });
  await ui.input(`填写书名 ${title}`, searchField, title, { route: 'search', all: [searchField] });
  await ui.tap(`执行搜索 ${title}`, searchSubmit, {
    route: 'search', all: [searchRow(title), text(title)],
  });
  const membershipBadge = { ...text('已在书架'), within: searchRow(title) };
  const settledSearch = { ...text('搜索'), within: searchSubmit };
  await ui.wait(`核对 ${title} 的搜索结果归属`, {
    route: 'search', all: [searchRow(title), ...(inBookshelf ? [membershipBadge] : []), ...(screenCapture ? [settledSearch] : [])],
    none: inBookshelf ? [] : [membershipBadge], screenCapture,
  });
}

async function openShelfNovelDetail(ui) {
  await coldShelf(ui);
  await search(ui, SHELF_NOVEL, true);
  await ui.tap('从已入架的搜索结果打开详情', searchRow(SHELF_NOVEL), {
    route: 'detail', all: [text(SHELF_NOVEL), sourceA, removeBook, switchSource, currentSourceName('ReaderNovelA')],
    none: [unavailableSourceName],
  });
}

function switchDrawerIdentity(ui) {
  const closeId = ui.value?.(switchClose, 'id');
  const match = /^reader-source-close:(\d+):(\d+):0$/u.exec(closeId ?? '');
  if (!match) {
    throw Error(`当前换源抽屉缺少唯一的归属关闭锚点: ${closeId ?? 'undefined'}`);
  }
  return match;
}

function switchDrawerGuard(ui) {
  const [, scopeId, attachment] = switchDrawerIdentity(ui);
  const ownClose = { id: `reader-source-close:${scopeId}:${attachment}:0` };
  const ownDrawer = { id: `reader-source-drawer:${scopeId}:${attachment}:0`, nearestContaining: ownClose };
  return [
    id(/^reader-source-progress:/),
    { id: `reader-source-detail-switching:${scopeId}`, notWithin: ownDrawer },
    { id: new RegExp(`^reader-source-detail-switching:(?!${scopeId}$).*$`, 'u') },
  ];
}

async function openShelfMore(ui) {
  await ui.tap('打开书架更多抽屉', shelfMore, {
    route: 'bookshelf', all: [shelfMoreSheet, text('书架操作'), downloadManagement], modalOpen: true,
  });
}

async function openLocalDetail(ui, captureBookActions = false) {
  if (!ui.has(shelfRowLocalMore)) {
    await ui.tap('切到书架列表以访问本地书操作', viewList, {
      ...bookshelfHome, all: [...bookshelfHome.all, viewList],
    });
    await revealShelfItem(ui, shelfRowLocalMore);
  }
  await ui.tap('打开本地书操作抽屉', shelfRowLocalMore, {
    route: 'bookshelf', all: [bookActions, bookInfo], modalOpen: true, screenCapture: captureBookActions,
  });
  await ui.tap('打开已导入 TXT 的书籍信息', bookInfo, {
    route: 'detail', all: [text(LOCAL_TXT), text('本地文件'), readBook], modalOpen: false,
  });
}

export const journeys = {
  async J1(ui) {
    await coldShelf(ui);
    await ui.tap('切换封面模式', viewCover, {
      route: 'bookshelf', all: [text(LOCAL_TXT)], none: [shelfRowNovelMore], screenCapture: true,
    });
    await revealShelfItem(ui, text(SHELF_NOVEL), '书架封面');
    await ui.wait('核对封面模式显示在线条目', {
      route: 'bookshelf', all: [text(SHELF_NOVEL)], none: [shelfRowNovelMore],
    });
    await ui.coldRestart('冷重启后核对封面模式持久化', {
      route: 'bookshelf', all: [text(LOCAL_TXT)], none: [shelfRowNovelMore], modalOpen: false,
    });
    await revealShelfItem(ui, text(SHELF_NOVEL), '书架封面');
    await ui.wait('核对冷重启后封面模式在线条目', {
      route: 'bookshelf', all: [text(SHELF_NOVEL)], none: [shelfRowNovelMore], modalOpen: false,
    });
    await ui.tap('返回书架顶部以恢复工具栏与列表切换', tab('bookshelf'), {
      route: 'bookshelf', all: [searchEntry, text(LOCAL_TXT), viewList], modalOpen: false,
    });
    await ui.tap('切换列表模式', viewList, {
      route: 'bookshelf', all: [shelfRowLocalMore, localShelfProgress(shelfRowLocalCard)],
      none: [{ ...text('*%'), within: localContinueCard }, { ...text('*%'), within: shelfRowLocalCard }],
      screenCapture: true,
    });
    await revealShelfItem(ui, shelfRowNovelMore);
    await ui.wait('核对列表模式显示在线条目', {
      route: 'bookshelf', all: [shelfRowNovelMore],
    });
    await revealShelfItem(ui, shelfRowLocalMore);
    if (ui.has(localContinueCard)) {
      await ui.wait('核对继续阅读卡与本地书架条目进度一致', {
        route: 'bookshelf',
        sameText: [localShelfProgress(localContinueCard), localShelfProgress(shelfRowLocalCard)],
      });
    }
    await ui.tap('展开书架筛选', shelfFilterToggle, {
      route: 'bookshelf', all: [shelfFilterLocal, shelfFilterAll],
    });
    await ui.tap('筛选本地书籍', shelfFilterLocal, {
      route: 'bookshelf', all: [shelfRowLocalMore], none: [shelfRowNovelMore],
    });
    await ui.tap('恢复全部来源', shelfFilterAll, {
      route: 'bookshelf', all: [shelfRowLocalMore],
    });
    await revealShelfItem(ui, shelfRowNovelMore);
    await ui.wait('核对恢复全部来源后显示在线条目', {
      route: 'bookshelf', all: [shelfRowNovelMore],
    });
    const expandedFilter = { ...selected(shelfFilterToggle), type: 'Button', enabled: 'true' };
    await reveal(ui, expandedFilter, shelfViewport, '已展开的书架筛选', 'down');
    await ui.tap('收起书架筛选', expandedFilter, {
      route: 'bookshelf', all: [{ ...shelfFilterToggle, selected: 'false' }], none: [shelfFilterLocal, shelfFilterAll],
    });
    await openShelfMore(ui);
    await ui.key('系统返回关闭书架更多抽屉', 'Back', {
      route: 'bookshelf', all: [shelfMore, searchEntry], none: [shelfMoreSheet], modalOpen: false,
    });
    const groups = enabled(/^reader-bookshelf-book-action-.*::edit-group$/);
    const multiSelect = enabled(/^reader-bookshelf-book-action-.*::multi-select$/);
    const groupCard = id(/^reader-shelf-group:.*:card$/);
    const defaultGroup = { ...selected(enabled(/^reader-shelf-group:.*:default$/)), within: groupCard, type: 'Button' };
    const groupClose = { ...enabled(/^reader-shelf-group:.*:close$/), within: groupCard, type: 'Button', clickable: 'true' };
    await revealShelfItem(ui, shelfRowLocalMore);
    await ui.tap('打开公开本地书的动作', shelfRowLocalMore, { all: [groups, multiSelect], modalOpen: true });
    await ui.tap('打开编辑分组弹窗', groups, {
      route: 'bookshelf', modalOpen: true, all: [{ ...text('编辑分组'), within: groupCard }, defaultGroup, groupClose],
      // Native ReaderBottomSheet (bindSheet) omits READER_LAYOUT_SURFACE_HINT; R9/R10/R13 stay enforced on BookshelfImportDialogCard below.
      requiredRules: ['R5', 'R8', 'R11', 'R12', 'R13'], screenCapture: true,
    });
    await ui.tap('关闭分组编辑，保留书架条目', groupClose, { ...bookshelfReady, all: [shelfRowLocalMore], none: [groupCard] });
    await ui.tap('再次打开本地书动作', shelfRowLocalMore, { all: [multiSelect], modalOpen: true });
    await ui.tap('进入多选并核对被选中书目', multiSelect, {
      route: 'bookshelfMultiSelect', all: [text(LOCAL_TXT), text('已选择 1 本')], requiredRules: ['R8', 'R13'],
    });
    const chosen = { ...label(LOCAL_TXT), type: 'Row', selected: 'true' };
    await ui.tap('撤销对该书的选中', chosen, { route: 'bookshelfMultiSelect', all: [text('已选择 0 本')], none: [chosen] });
    await ui.key('退出多选并保留原书架', 'Back', bookshelfReady);
    await openShelfMore(ui);
    await ui.tap('打开本地导入并核对可用入口', enabled(/^reader-bookshelf-more-action-.*::import$/), {
      route: 'bookshelf', modalOpen: true,
      all: [text('导入本地书籍'), action('选择文件'), action('取消'), enabled('reader-local-import-close')],
      requiredRules: ['R9', 'R10', 'R13'], screenCapture: true,
    });
    const selectLocal = { ...action('选择文件'), first: true };
    await ui.tap('提交公开夹具的原书并核对重复导入回读', selectLocal, {
      route: 'bookshelf', all: [text('导入完成'), { text: '已在书架', type: 'Text' }, action('完成')],
      none: [text('新增成功')], screenCapture: true,
    });
    await ui.tap('完成导入，原书条目保持可操作', action('完成'), bookshelfReady);
    ui.externalCoverage('系统文件提供方选择与授权', '本旅程使用隔离夹具的已验证原书');
  },

  async J2(ui) {
    await openShelfNovelDetail(ui);
    await ui.tap('打开详情换源抽屉', switchSource, {
      route: 'detail', all: [switchClose, switchDrawer], modalOpen: true,
      transition: surface('source-switch-drawer'), filmstrip: true,
    });
    await ui.tap('关闭换源并验证详情动作恢复', switchClose, {
      route: 'detail', all: [removeBook, switchSource, currentSourceName('ReaderNovelA')],
      none: [switchClose, unavailableSourceName], modalOpen: false, screenCapture: true,
    });
    const readyCandidates = { route: 'detail', all: [switchClose, switchDrawer, switchCandidateList,
      { ...text(/^已找到 [1-9]\d* 个可用书源$/u), within: switchDrawer }], modalOpen: true,
      transition: surface('source-switch-drawer') };
    await ui.tap('重新打开换源并等待可用备选', switchSource, readyCandidates);
    await reveal(ui, switchCandidateB, switchCandidateList, '换源候选列表');
    await ui.wait('核对换源抽屉中的可用备选', {
      ...readyCandidates, transition: undefined,
      all: [switchClose, switchDrawer, switchCandidateList, switchCandidateB], screenCapture: true,
    });
    // The action stays available. The exact pending book reports the Core conflict at the action boundary.
    await ui.tap('切换到 ReaderNovelB 并验证停留在详情页', switchCandidateB, {
      route: 'detail', all: [text(SHELF_NOVEL), sourceB, removeBook, switchSource, readBook,
        currentSourceName('ReaderNovelB'), text('详情已切换至 ReaderNovelB')],
      forbidObserved: switchDrawerGuard(ui),
      observedFeatures: ['source-switch-detail-inline'],
      none: [switchClose, unavailableSourceName], modalOpen: false, screenCapture: true,
    });
    await ui.tap('点按已换源详情的移除书架并核对待结算提示', removeBook, {
      route: 'detail', all: [sourceB, removeBook, text('此书正在确认换源。打开正文完成切换后，即可移出书架。')],
      none: [text('移出书架')], modalOpen: false,
    });
    await ui.tap('从切源后的详情显式进入阅读', readBook, {
      route: 'reading', all: [readingStage, id(/^reader-source-trigger:.*novel-b\.reader-journeys\.invalid.*"reader-body"\]$/),
        { ...text(FIRST_REMOTE_CHAPTER), within: readingStage },
        { ...text('ReaderNovelB 验证正文 1。'), within: readingStage }],
      forbidObserved: [text('正在切换书源'), { label: '正在切换书源' }, text('书源已切换')],
      none: [switchClose], modalOpen: false, screenCapture: true,
    });
    await ensureReadingMode(ui);
    await ui.key('从切源后的阅读返回详情', 'Back', {
      route: 'detail', all: [text(SHELF_NOVEL), sourceB, removeBook, switchSource, currentSourceName('ReaderNovelB')],
      none: [unavailableSourceName], modalOpen: false,
    });
    const originalSource = { ...switchCandidateB,
      label: /^(ReaderNovelA|https:\/\/novel-a\.reader-journeys\.invalid)(?:[,，]|$)/ };
    await ui.tap('再次打开换源用于目录入口验收', switchSource, readyCandidates);
    await reveal(ui, originalSource, switchCandidateList, '原书源候选');
    await ui.tap('切回 ReaderNovelA 并在详情确认换源结果', originalSource, {
      route: 'detail', all: [sourceA, removeBook, text('详情已切换至 ReaderNovelA')],
      forbidObserved: switchDrawerGuard(ui),
      observedFeatures: ['source-switch-detail-inline'],
      none: [switchClose], modalOpen: false,
    });
    const detailDirectory = { ...enabled(/^reader-detail-directory:\[/u), label: '完整目录' };
    const detailScroll = { type: 'Scroll', nearestContaining: id('reader-detail-directory-summary') };
    const directoryChapter = { ...label(SECOND_REMOTE_CHAPTER), type: 'Button' };
    const repeatedSwitch = [text('正在切换书源'), { label: '正在切换书源' }, text('书源已切换')];
    await reveal(ui, detailDirectory, detailScroll, '详情目录入口');
    await ui.tap('从换源后的详情打开完整目录', detailDirectory, {
      route: 'directory', all: [directoryChapter], forbidObserved: repeatedSwitch, modalOpen: false,
    });
    await ui.tap('从详情目录打开新书源第二章并核对正文', directoryChapter, {
      route: 'reading', all: [readingStage, id(/^reader-source-trigger:.*novel-a\.reader-journeys\.invalid.*"reader-body"\]$/),
        { ...text(SECOND_REMOTE_CHAPTER), within: readingStage },
        { ...text('ReaderNovelA 验证正文 2。'), within: readingStage }],
      forbidObserved: repeatedSwitch, modalOpen: false, screenCapture: true,
    });
    await ui.key('目录进入阅读后返回原目录', 'Back', {
      route: 'directory', all: [directoryChapter], forbidObserved: repeatedSwitch, modalOpen: false,
    });
    await ui.key('关闭原目录并核对详情已保存第二章', 'Back', {
      route: 'detail', all: [sourceA, removeBook, switchSource,
        { id: 'reader-detail-reading-title', text: SECOND_REMOTE_CHAPTER }],
      forbidObserved: repeatedSwitch, modalOpen: false,
    });
    await ui.key('返回搜索并核对新源仍对应在架书籍', 'Back', {
      route: 'search', all: [{ ...text('已在书架'), within: searchRow(SHELF_NOVEL) }],
    });
    const clearQuery = { type: 'Button', enabled: 'true', clickable: 'true', within: id('reader-bookshelf-search-field') };
    const history = id('reader-search-history-viewport');
    const searchedBook = { type: 'Text', originalText: SHELF_NOVEL, within: history };
    await ui.tap('清除当前搜索词并恢复历史', clearQuery, {
      route: 'search', all: [searchField, history, searchedBook],
      none: [searchRow(SHELF_NOVEL)], requiredRules: ['R12'], screenCapture: true,
    });
    await ui.tap('进入搜索历史管理状态', { ...action('管理'), within: history }, {
      route: 'search', all: [{ ...action('全部清空'), within: history }, { ...action('完成'), within: history }],
    });
    await ui.tap('清空公开夹具的搜索历史', { ...action('全部清空'), within: history }, {
      route: 'search', all: [text('暂无搜索历史'), searchField],
      none: [searchedBook], requiredRules: ['R12'],
    });
  },

  async J3(ui) {
    await coldShelf(ui);
    await search(ui, NEW_NOVEL, false, true);
    await ui.tap('打开未入架的新书详情', searchRow(NEW_NOVEL), {
      route: 'detail', all: [text(NEW_NOVEL), addBook], none: [removeBook],
    });
    await ui.tap('加入书架并等待入架回读', addBook, {
      route: 'detail', all: [removeBook], none: [addBook],
    });
    await ui.key('回到搜索确认已入架标签同步', 'Back', {
      route: 'search', all: [{ ...text('已在书架'), within: searchRow(NEW_NOVEL) }],
    });
    await ui.tap('重新打开已入架详情', searchRow(NEW_NOVEL), {
      route: 'detail', all: [removeBook],
    });
    await ui.tap('打开移除书架确认', removeBook, {
      route: 'detail', all: [text('移出书架'), text(/^移除“ReaderNewNovel”（1 本书）？书源、阅读进度和已缓存正文将保留/), { type: 'Text', text: '移除' }],
    });
    await ui.tap('确认移除并等待入架状态复位', { type: 'Text', text: '移除' }, {
      route: 'detail', all: [addBook], none: [text('移出书架'), removeBook], modalOpen: false,
    });
    await ui.key('从详情返回搜索并核对标签撤下', 'Back', {
      route: 'search', all: [searchRow(NEW_NOVEL)], none: [{ ...text('已在书架'), within: searchRow(NEW_NOVEL) }],
    });
    await ui.key('回到书架核对新书已移除', 'Back', {
      route: 'bookshelf', all: [text(LOCAL_TXT)], none: [text(NEW_NOVEL)],
    });
    await revealShelfItem(ui, text(SHELF_NOVEL));
    await ui.wait('核对原书架样本保留且新书已移除', {
      route: 'bookshelf', all: [text(SHELF_NOVEL)], none: [text(NEW_NOVEL)],
    });
  },

  async J4(ui) {
    await coldShelf(ui);
    const mode = await openLocalReader(ui);
    const pageA = { id: 'reader-page-slot-a', enabled: 'true' };
    const pageB = { id: 'reader-page-slot-b', enabled: 'true' };
    if (mode === 'paged') {
      const [beforeSwipe, afterSwipe] = ui.has(pageA) ? [pageA, pageB] : [pageB, pageA];
      const atLastChapter = ui.has({ text: /第三十二章/u, within: beforeSwipe });
      await ui.swipe(
        atLastChapter ? '右滑翻页并核对绘制页面切换' : '左滑翻页并核对绘制页面切换',
        readingStage,
        atLastChapter ? 'right' : 'left',
        {
          route: 'reading', all: [readingStage, afterSwipe], none: [beforeSwipe], screenCapture: true,
        },
      );
    } else {
      await ui.swipe('连续正文向上滚动', stageMode(mode), 'up', { ...steadyReader(mode), screenCapture: true });
    }
    await openReadingDirectory(ui, 8);
    const target = ui.has(controlTitle(SECOND_LOCAL_CHAPTER)) ? THIRD_LOCAL_CHAPTER : SECOND_LOCAL_CHAPTER;
    await jumpToLocalChapter(ui, target);
    await ui.coldRestart('冷重启后返回书架准备核对章节进度持久化', bookshelfReady);
    await openLocalReader(ui);
    await ui.wait('冷重启重开本地正文仍停留在目标章节', {
      route: 'reading', all: [readingStage, { type: 'Text', text: target, within: readingStage }], modalOpen: false,
    });
    await verifyNativeReadingSheets(ui);
    await ui.key('退出本地阅读返回详情', 'Back', {
      route: 'detail', all: [text(LOCAL_TXT), readBook],
    });
    await ui.key('从本地详情返回书架', 'Back', { route: 'bookshelf', all: [text(LOCAL_TXT)] });
    await verifyOnlineDirectoryTarget(ui);
  },

  async J5(ui) {
    await coldShelf(ui);
    await openShelfMore(ui);
    const downloadList = { type: 'List', id: /^reader-editing-scroll:\d+$/u };
    const novelRow = { id: /^reader-download:book-title:.*ReaderShelfNovel/, enabled: 'true', within: downloadList };
    const downloadFilter = id('reader-download:filter');
    // The Button owns the spoken label. DumpLayout preserves its visual Text as originalText.
    const statusChips = [
      ['all', '全部状态'], ['active', '下载中'], ['saved', '已下载'], ['missing', '未下载'],
    ].map(([state, label]) => ({
      type: 'Text', originalText: label,
      within: { type: 'Button', id: `reader-download:filter-${state}`, enabled: 'true', clickable: 'true' },
    }));
    await ui.tap('从书架进入下载管理', downloadManagement, {
      route: 'downloads', all: [text('下载管理'), downloadList, downloadFilter],
      modalOpen: false, screenCapture: true, requiredRules: ['R12', 'R13'],
    });
    await ui.tap('打开下载状态筛选', downloadFilter, {
      route: 'downloads', all: [text('筛选'), ...statusChips], modalOpen: true, requiredRules: ['R9', 'R10'],
    });
    await ui.key('关闭下载筛选后恢复列表交互', 'Back', {
      route: 'downloads', all: [downloadList, downloadFilter],
      none: statusChips.map(chip => id(chip.within.id)), modalOpen: false,
    });
    await reveal(ui, novelRow, downloadList, '下载书目列表', 'up', { baseSwipes: 7 });
    await ui.wait('核对下载列表中的在线小说条目', { route: 'downloads', all: [downloadList, novelRow], modalOpen: false });
    await ui.tap('打开在线小说的章节下载列表', novelRow, {
      route: 'downloads', all: [text('章节下载'), text(FIRST_REMOTE_CHAPTER), text(SECOND_REMOTE_CHAPTER)],
    });
    const secondChapterActions = {
      id: /^reader-download:chapter-menu:/u,
      enabled: 'true',
      within: { type: 'ListItem', nearestContaining: text(SECOND_REMOTE_CHAPTER) },
    };
    const savedChapter = { id: /chapter-reading:.*\/book\/ReaderShelfNovel\/chapter\/2.*"action"\]$/, enabled: 'true' };
    const downloadChapter = { id: 'reader-download:sheet-action:download', enabled: 'true' };
    const chapterSheet = { route: 'downloads', all: [text(/^章节操作 · 已选 1/)], modalOpen: true };
    const cached = ui.has(savedChapter);
    await ui.tap('打开第二章操作', secondChapterActions, chapterSheet);
    if (cached) {
      const confirm = { id: 'reader-download:confirm', enabled: 'true' };
      await ui.tap('打开公开样本第二章的缓存删除确认', { id: 'reader-download:sheet-action:deleteLocal', enabled: 'true' }, {
        route: 'downloads', all: [text(/^确认删除内容 · 1章/), confirm], modalOpen: true,
      });
      await ui.tap('仅删除公开样本第二章的缓存以重跑下载', confirm, {
        route: 'downloads', all: [secondChapterActions], none: [savedChapter, confirm], modalOpen: false,
      });
      await ui.tap('重新打开第二章操作', secondChapterActions, chapterSheet);
    }
    const queued = { ...text('等待中'), within: secondChapterActions.within };
    const transferring = { ...text('下载中'), within: secondChapterActions.within };
    const pending = { ...text(/^(等待中|下载中)$/u), within: secondChapterActions.within };
    const downloaded = { ...text('已下载'), within: secondChapterActions.within };
    const downloadState = { route: 'downloads', all: [text(SECOND_REMOTE_CHAPTER)], modalOpen: false, requiredRules: ['R13'] };
    const downloadAccepted = { ...downloadState, any: [pending, downloaded] };
    await ui.tap('提交第二章下载，核对待处理或已保存状态', downloadChapter, downloadAccepted);
    const pendingBefore = ui.has(pending);
    const transferringBefore = ui.has(transferring);
    const queuedBefore = ui.has(queued);
    await ui.resumeDownloadFixture('返回同一 Reader 实例，核对原章节下载状态', downloadAccepted);
    const pendingAfter = ui.has(pending);
    const transferringAfter = ui.has(transferring);
    const queuedAfter = ui.has(queued);
    if (transferringBefore && transferringAfter) {
      ui.note('公开样本章节在切换前后均保留活动传输状态', { chapter: SECOND_REMOTE_CHAPTER, uiState: '下载中' });
    } else if (pendingBefore && pendingAfter) {
      const uiState = queuedBefore && queuedAfter
        ? '等待中'
        : (transferringBefore ? '下载中→等待中' : '等待中→下载中');
      ui.note('公开样本章节在切换前后均保留待处理状态', { chapter: SECOND_REMOTE_CHAPTER, uiState });
      ui.externalCoverage('活动传输的前后台续传', '切换前后未同时捕捉到活动传输（下载中）状态，仅观察到等待中或阶段切换');
    } else {
      ui.externalCoverage('前后两侧的待处理状态连续性', '公开样本未能在切换前后均捕捉到等待中或下载中状态');
      ui.externalCoverage('活动传输的前后台续传', '公开样本未能在切换前后均捕捉到活动传输（下载中）状态');
    }
    await ui.wait('确认返回前台后第二章已保存', {
      ...downloadState, all: [...downloadState.all, downloaded, savedChapter], screenCapture: true,
    });
    await ui.key('从章节下载返回管理首页', 'Back', {
      route: 'downloads', all: [text('下载管理'), downloadList], modalOpen: false,
    });
    const novelCount = { type: 'Text', text: /^已下载 [12] \/ 2 章$/, within: [downloadList, novelRow] };
    await reveal(ui, novelCount, downloadList, '下载书目列表', ['up', 'down'], { baseSwipes: 7 });
    await ui.wait('核对返回后在线小说的已下载章节数', {
      route: 'downloads', all: [novelCount],
    });
    await ui.key('退出下载管理回到书架', 'Back', { route: 'bookshelf', all: [searchEntry] });
  },

  async J6(ui) {
    await coldShelf(ui);
    await search(ui, COMIC, false);
    await ui.tap('从搜索打开漫画详情', searchRow(COMIC), {
      route: 'detail', all: [text(COMIC), readBook],
    });
    const mangaStage = id(/^reader-source-trigger:.*comic-.*"reader-body"\]$/);
    await ui.tap('进入漫画阅读并等待原生图片列表', readBook, {
      route: 'reading', all: [mangaStage, { type: 'ListItem', within: mangaStage }],
    });
    const mangaSwitch = { id: /^reader-source-trigger:.*"manga-source"\]$/, enabled: 'true' };
    await ui.tap('点漫画画布唤出工具栏', mangaStage, {
      route: 'reading', all: [mangaSwitch, { type: 'Slider', within: mangaStage }], screenCapture: true,
    });
    const mangaPosition = { type: 'Slider', id: 'reader-manga-page-slider', within: mangaStage };
    await ui.slideTo('定位漫画章末并核对页码', mangaPosition, 1, {
      route: 'reading', all: [mangaPosition, text('2 / 2'), action('上一页')], screenCapture: true,
    });
    await ui.tap('退到首张并核对上一页不可用', action('上一页'), {
      route: 'reading', all: [text('1 / 2'), mangaSwitch], none: [action('上一页')],
    });
    const mangaPicker = {
      route: 'reading', all: [switchClose, text(/^(ReaderComic[AB]|https:\/\/comic-[ab]\.reader-journeys\.invalid)$/)], modalOpen: true,
    };
    const mangaToolbar = {
      route: 'reading', all: [mangaStage, mangaSwitch], none: [switchClose], modalOpen: false,
    };
    await ui.tap('打开漫画换源抽屉并等待候选来源', mangaSwitch, mangaPicker);
    await ui.tap('关闭漫画换源抽屉并恢复原阅读工具栏', switchClose, mangaToolbar);
    await ui.tap('使用恢复后的工具栏再次打开漫画换源', mangaSwitch, mangaPicker);
    await ui.key('系统返回关闭再次打开的抽屉', 'Back', mangaToolbar);
    await ui.key('再次返回收起工具栏，仍停留在漫画正文', 'Back', {
      route: 'reading', all: [mangaStage, { type: 'ListItem', within: mangaStage }],
      none: [id(mangaSwitch.id), mangaPosition, switchClose], modalOpen: false,
    });
    await ui.key('退出漫画阅读并返回漫画详情', 'Back', {
      route: 'detail', all: [text(COMIC), readBook], modalOpen: false,
    });
  },

  async J7(ui) {
    await coldShelf(ui);
    const discoverEnvironment = ui.environment();
    const nativeChrome = discoverEnvironment?.nativeChrome === true;
    const classicHeaderRules = ['R1', 'R2', ...((discoverEnvironment?.fontScale ?? 1) >= 1 ? ['R3'] : []), 'R4'];
    await ui.tap('切换到发现', tab('discover'), {
      route: 'discover',
      all: [nativeChrome ? scrollingTitle('发现', 'List') : text('发现'), discoverRefresh, tab('settings')],
      requiredRules: nativeChrome ? ['R5'] : classicHeaderRules,
    });
    const settingsWidth = ui.environment()?.widthVp;
    const scrollingSettingsTitle = nativeChrome && Number.isFinite(settingsWidth) && settingsWidth > 0 &&
      !readerIsExpandedWidth(settingsWidth);
    await ui.tap('切换到设置', tab('settings'), {
      ...settingsHome,
      all: scrollingSettingsTitle ? [scrollingTitle('设置', 'Scroll'), tab('settings')] : settingsHome.all,
      requiredRules: ['R12', 'R13'], screenCapture: true,
    });
    await reveal(ui, general, settingsScroll, '设置首页', 'down');
    for (const [heading, endpoint] of [['通用与界面', general], ['内容与阅读', enabled('reader-settings-source-management')],
      ['数据与存储', action('下载管理')], ['其他', action('关于 Reader')]]) {
      await reveal(ui, endpoint, settingsScroll, '设置首页');
      await ui.wait(`核对设置分组 ${heading} 和其入口`, { route: 'settings', all: [text(heading), endpoint] });
    }
    await openLicenses(ui);
    await reveal(ui, enabled('reader-settings-source-management'), settingsScroll, '设置首页', 'down');
    await ui.tap('打开书源管理并核对已导入的书源', id('reader-settings-source-management'), {
      route: 'source', all: [text('书源管理'), id('reader-source-content'), text(/^(ReaderNovel[AB]|ReaderCatalogSourceAlpha)$/u)], screenCapture: true,
    });
    await ui.key('从书源管理返回设置', 'Back', {
      route: 'settings', all: [id('reader-settings-source-management'), tab('bookshelf')],
    });
    await ui.tap('切回书架并核对原条目', tab('bookshelf'), {
      route: 'bookshelf', all: [searchEntry, text(LOCAL_TXT)],
    });
    await revealShelfItem(ui, text(SHELF_NOVEL));
    await ui.wait('核对切回书架后在线条目仍在', {
      route: 'bookshelf', all: [searchEntry, text(SHELF_NOVEL)],
    });
  },

  async J8(ui) {
    const localShelf = { route: 'bookshelf', all: [searchEntry, text(LOCAL_TXT)], modalOpen: false };
    await ui.wait('冷启动并核对无书源夹具的本地 TXT', localShelf);
    if (!ui.has(shelfRowLocalMore)) {
      await ui.tap('切到列表以保留待测本地书操作', viewList, {
        ...localShelf, all: [...localShelf.all, shelfRowLocalMore],
      });
    }
    await ui.tap('打开搜索以核对无结果态', searchEntry, { route: 'search', all: [searchField] });
    await ui.input('填写公开无匹配关键词', searchField, NO_MATCH, { route: 'search', all: [searchField] });
    await ui.tap('提交搜索并核对无结果态', searchSubmit, {
      route: 'search',
      all: [
        text('无可用在线书源'),
        text('请前往管理书源启用支持搜索的在线书源'),
        { id: 'reader-search-retry', enabled: 'true', label: '重新搜索' },
        label('管理书源'),
      ],
      none: [id(/^reader-search-result:/), text('没有找到相关书籍'), text(/已搜索 0 个书源/u)],
      requiredRules: ['R7', 'R12'],
      screenCapture: true,
    });
    await ui.key('从无结果态返回书架并保留本地书列表项', 'Back', {
      ...localShelf, all: [...localShelf.all, shelfRowLocalMore],
    });

    await openLocalDetail(ui, true);
    await ui.tap('打开本地 TXT 并等待正文', readBook, { route: 'reading', all: [readingStage] });
    const mode = await ensureReadingMode(ui);
    const appearanceEntry = { id: 'reader-control-entry-appearance', enabled: 'true' };
    const appearance = id('reader-control-module-appearance');
    const readerTheme = scheme => ({ id: `reader-control-theme-${scheme}`, enabled: 'true', within: appearance });
    const themeEvidence = { requiredRules: ['R14'], features: ['reading-appearance'] };
    await ui.tap('唤出阅读控制并定位外观入口', readingStage, {
      route: 'reading', all: [appearanceEntry], modalOpen: true,
    });
    await ui.tap('打开阅读外观设置', appearanceEntry, {
      route: 'reading', all: [appearance, readerTheme('day'), readerTheme('night')], modalOpen: true, ...themeEvidence,
    });
    if (ui.scheme() === 'night') {
      await ui.tap('先将公开样本切到日间以验证夜间切换', readerTheme('day'), {
        route: 'reading', all: [readerTheme('day'), readerTheme('night')], modalOpen: true, scheme: 'day',
      });
    }
    await ui.tap('选择夜间阅读主题并确认应用深色生效', readerTheme('night'), {
      route: 'reading', all: [appearance], modalOpen: true, scheme: 'night', ...themeEvidence,
    });
    await ui.key('从阅读外观设置返回阅读控制', 'Back', {
      route: 'reading', all: [appearanceEntry], none: [appearance], modalOpen: true, scheme: 'night',
    });
    await ui.key('关闭阅读控制并核对夜间正文的主输入恢复', 'Back', {
      route: 'reading', all: [readingStage, stageMode(mode)],
      none: [appearanceEntry, appearance], modalOpen: false, scheme: 'night', requiredRules: ['R5', 'R6'], screenCapture: true,
    });
    await ui.key('返回夜间详情并核对本地书动作', 'Back', {
      route: 'detail', all: [text(LOCAL_TXT), readBook], modalOpen: false, scheme: 'night', requiredRules: ['R7'],
    });
    await ui.key('返回夜间书架并核对原条目', 'Back', {
      ...localShelf, all: [...localShelf.all, shelfRowLocalCard], scheme: 'night', requiredRules: ['R7'],
    });
    await ui.tap('点击返回后保留的本地书卡继续阅读', shelfRowLocalCard, {
      route: 'reading', all: [readingStage, stageMode(mode)], modalOpen: false, scheme: 'night',
    });
    await ui.key('从书架卡片发起的阅读返回夜间书架', 'Back', {
      ...localShelf, scheme: 'night', requiredRules: ['R7'],
    });
    await ui.coldRestart('冷重启后核对深色主题持久化', {
      ...localShelf, scheme: 'night',
    });
    const general = { id: 'reader-settings-general', enabled: 'true' };
    const day = action('浅色');
    await ui.tap('打开夜间设置首页', tab('settings'), {
      ...settingsHome, modalOpen: false, scheme: 'night',
    });
    await reveal(ui, general, settingsScroll, '设置首页', 'down');
    await ui.tap('进入夜间通用设置核对主题控件', general, {
      route: 'settings', all: [text('App 主题'), day, { ...action('深色'), selected: 'true' }],
      modalOpen: false, scheme: 'night', screenCapture: true,
    });
    await ui.tap('切回日间并核对通用设置恢复', day, {
      route: 'settings', all: [text('App 主题'), { ...day, selected: 'true' }], modalOpen: false, scheme: 'day',
    });
  },

  async J9(ui) {
    const mode = await openLocalReader(ui);
    await openReadingDirectory(ui);
    await ui.tap(`选择目录锚点 ${SECOND_LOCAL_CHAPTER}`, chapterRow(SECOND_LOCAL_CHAPTER), {
      ...steadyReader(mode),
      all: [...steadyReader(mode).all, { type: 'Text', text: SECOND_LOCAL_CHAPTER, within: readingStage },
        { type: 'Text', text: /第 02 个检查位置/u, within: readingStage }],
      none: [readerDirectoryContent, controlTopBar],
    });
    const tts = playbackScroll('tts');
    const revealTts = (selector, name) => revealPlayback(ui, tts, [selector], name);
    const toggle = transport('tts', 'toggle');
    const next = transport('tts', 'next');
    const previous = transport('tts', 'previous');
    const stop = transport('tts', 'stop');
    const stopDisabled = transport('tts', 'stop', false);
    const picker = id('reader-control-tts-overlay');
    const manager = id('reader-control-tts-manager-overlay');
    const closeTtsOverlay = { ...enabled(/^reader-tts-config:\d+:close$/u), type: 'Button', clickable: 'true' };
    const choiceRow = field => enabled(new RegExp(`^reader-tts-config:\\d+:${field}$`));
    await controls(ui, 'tts', true);
    await ui.wait('核对停止不可用和播放可用分别呈现', {
      route: 'reading', all: [tts, toggle, stopDisabled], none: [stop],
      requiredRules: ['R13', 'R14'], features: ['tts-transport'], screenCapture: true,
    });
    await revealPlaybackTimerRow(ui, tts, 'reader-control-tts-timer-cycle', 'reader-control-tts-more-button');
    const rate = { ...enabled('reader-control-tts-rate-slider'), type: 'Slider', within: tts };
    const rateValue = { type: 'Text', text: /^\d\.\d\d×$/, within: tts };
    await revealTts(rate, '朗读设置');
    const initialRate = ui.value(rateValue);
    if (initialRate === undefined) ui.block('当前窗口未同时暴露语速滑块与唯一的数值读数');
    await ui.slideTo('调整语速并核对新读数', rate, initialRate === '2.00×' ? .25 : .95, {
      route: 'reading', all: [rate, rateValue], none: [text(initialRate)],
    });
    let availableVoice = true;
    const moreTtsButton = enabled('reader-control-tts-more-button');
    const ttsDetails = playbackScroll('tts-details');
    await revealTts(moreTtsButton, '更多设置');
    await ui.tap('打开朗读更多设置', moreTtsButton, {
      route: 'reading', all: [ttsDetails], modalOpen: true,
    });
    await reveal(ui, action('15 分钟'), ttsDetails, '定时停止', 'up', { avoid: { type: 'Slider', within: ttsDetails } });
    await ui.tap('选择 15 分钟定时停止，核对选中项', action('15 分钟'), {
      route: 'reading', all: [selected(action('15 分钟'))],
    });
    await ui.tap('关闭定时以允许自动跨章', action('关闭'), { route: 'reading', all: [selected(action('关闭'))] });
    for (const [field, title] of [['voice', '音色选项'], ['engine', '语音引擎'], ['language', '朗读语言'],
      ['session', '音频会话'], ['failure', '不可用处理']]) {
      const trigger = choiceRow(field);
      await reveal(ui, trigger, ttsDetails, '音频配置', 'up', { avoid: { type: 'Slider', within: ttsDetails } });
      await ui.tap(`打开${title}并核对首帧与完整内容`, trigger, {
        route: 'reading', all: [picker, { ...text(title), within: picker }, { ...closeTtsOverlay, within: picker }],
        requiredRules: ['R9', 'R10', 'R13'], transition: surface(picker.id), screenCapture: true,
      });
      if (field === 'voice') {
        const noVoice = { text: /^当前没有可用的系统音色/, within: picker };
        const audition = { ...action('试听'), within: picker, first: true };
        if (ui.has(noVoice)) {
          availableVoice = false;
          ui.defer('原生音色试听、朗读启停与自动跨章', '当前 VM 的音色选择器回读为无可用系统音色');
        } else {
          availableVoice = await ui.audition('试听首个可用系统音色', audition, {
            route: 'reading', all: [picker, { ...closeTtsOverlay, within: picker }], screenCapture: true,
          });
        }
      }
      if (field === 'engine') {
        const manageOnline = { type: 'Text', originalText: '管理在线 TTS', enabled: 'true',
          within: [picker, { type: 'Button', enabled: 'true', clickable: 'true' }] };
        await ui.tap('进入在线 TTS 管理表单', manageOnline, {
          route: 'reading', all: [manager, id('reader-tts-manager-form'), { ...closeTtsOverlay, within: manager }],
          requiredRules: ['R9', 'R10', 'R14'], features: ['online-tts-editor'],
          transition: surface(manager.id), screenCapture: true,
        });
        await ui.tap('关闭在线 TTS 管理表单并恢复模块输入', { ...closeTtsOverlay, within: manager }, {
          route: 'reading', all: [ttsDetails, trigger], none: [manager, picker],
        });
      } else {
        await ui.tap(`关闭${title}并恢复原配置行`, { ...closeTtsOverlay, within: picker }, {
          route: 'reading', all: [ttsDetails, trigger], none: [picker],
        });
      }
    }
    if (!availableVoice) return;
    const closeDetails = async playing => {
      await ui.key('关闭朗读更多设置', 'Back', { route: 'reading', all: [tts], none: [ttsDetails] });
      const target = playing ? stop : toggle;
      await revealPlayback(ui, tts, [target], playing ? '停止朗读控件' : '朗读播放控件', 'down');
      await ui.wait('核对返回后的朗读控制状态', {
        route: 'reading', all: playing ? [tts, stop] : [tts, toggle, stopDisabled], none: [ttsDetails],
      });
    };
    await closeDetails(false);
    await ui.tap('启动朗读并验证单所有者变身', toggle, {
      ...steadyReader(mode), all: [...steadyReader(mode).all, ...capsuleState('朗读', true)],
      none: [tts], transition: launch('tts'), filmstrip: true,
    });
    await togglePlayback(ui, '朗读', mode);
    await returnFromPlaybackCapsule(ui, mode, 'tts', '朗读', toggle);
    await ui.tap('跳到下一句，核对上句恢复可用', next, {
      route: 'reading', all: [tts, previous, stop], requiredRules: ['R14'], features: ['tts-transport'],
    });
    await ui.tap('退回上一句，核对下一句可用', previous, { route: 'reading', all: [tts, next, stop] });
    // Pause before measuring. With two short sentences a live chapter can finish while the VM exports its tree.
    const paused = { ...toggle, selected: 'false' };
    await ui.tap('暂停朗读以固定当前章节和逐句位置', { ...toggle, selected: 'true' }, {
      route: 'reading', all: [tts, paused, stop, { ...text('已暂停'), within: tts }],
    });
    const title = ui.value(controlTitle(/测试编号 \d+$/u));
    const chapter = /测试编号 (\d+)$/u.exec(title ?? '');
    if (!chapter) ui.block('暂停朗读后没有可识别的章节编号');
    const seek = { ...enabled('reader-control-tts-seek-slider'), type: 'Slider', within: ttsDetails };
    const openSeek = async () => {
      await revealTts(moreTtsButton, '更多设置');
      await ui.tap('从暂停状态打开逐句定位', moreTtsButton, {
        route: 'reading', all: [ttsDetails], modalOpen: true,
      });
      await reveal(ui, seek, ttsDetails, '朗读播放区', ['down', 'up'], { avoid: { type: 'Slider', within: ttsDetails } });
      if (!ui.has(seek)) ui.block('当前章未暴露可操作的逐句定位滑块');
    };
    const position = last => ({
      route: 'reading', modalOpen: true, screenCapture: true,
      all: [ttsDetails, { ...seek, text: last ? /^1(?:\.0+)?$/u : /^0(?:\.0+)?$/u },
        { ...text(last ? '朗读进度位置 · 2 / 2' : '朗读进度位置 · 1 / 2'), within: ttsDetails }],
    });
    await openSeek();
    for (const last of [false, true]) {
      const label = last ? '末句' : '首句';
      await ui.slideTo(`暂停状态定位到${label}并核对滑块和段落`, seek, last ? 1 : 0, position(last));
      // Slider and label share seekPreview. Rebuild the module before accepting either endpoint.
      await closeDetails(true);
      if (!ui.has(controlTitle(title))) throw Error('定位过程中朗读章节发生变化');
      await openSeek();
      await ui.wait(`重开更多设置确认${label}位置已生效`, position(last));
    }
    await closeDetails(true);
    if (!ui.has(controlTitle(title))) throw Error('恢复朗读前章节发生变化');
    await ui.tap('从暂停的末句继续朗读并验证实际跨到下一章', paused, {
      ...steadyReader(mode), all: [...steadyReader(mode).all, ...capsuleState('朗读', true)],
      none: [tts], transition: [launch('tts'),
        { ...chapterAdvance('reader-chapter-local'), fromChapterIndex: Number(chapter[1]) - 1 }], filmstrip: true,
    });
    await returnFromPlaybackCapsule(ui, mode, 'tts', '朗读', stop);
    await ui.tap('停止朗读，核对启用态返回不可用', stop, {
      route: 'reading', all: [toggle, stopDisabled], none: [stop],
      requiredRules: ['R14'], features: ['tts-transport'], screenCapture: true,
    });
  },

  async J10(ui) {
    const mode = await openLocalReader(ui);
    const auto = playbackScroll('autoPage');
    const toggle = transport('auto-page', 'toggle');
    const stop = transport('auto-page', 'stop');
    const stopDisabled = transport('auto-page', 'stop', false);
    const next = transport('auto-page', 'next');
    const previous = transport('auto-page', 'previous');
    const speed = { ...enabled('reader-auto-speed-slider'), type: 'Slider', within: auto };
    const speedValue = { id: 'reader-auto-speed-current', type: 'Text', text: '2 秒', within: auto };
    await openReadingDirectory(ui);
    const current = ui.has(controlTitle(SECOND_LOCAL_CHAPTER)) ? THIRD_LOCAL_CHAPTER : SECOND_LOCAL_CHAPTER;
    await jumpToLocalChapter(ui, current);
    await controls(ui, 'autoPage', true);
    await ui.wait('核对自动翻页停止与启动的可用状态', {
      route: 'reading', all: [auto, toggle, stopDisabled, next], none: [stop],
      requiredRules: ['R14'], features: ['auto-page-transport'], screenCapture: true,
    });
    await revealPlaybackTimerRow(ui, auto, 'reader-control-auto-page-timer-cycle', 'reader-control-auto-page-more');
    await revealPlayback(ui, auto, [speed], '自动翻页模块', ['down', 'up']);
    await ui.slideTo('把自动翻页间隔调到下限并回读', speed, 0, {
      route: 'reading', all: [speed, speedValue],
    });
    await revealPlayback(ui, auto, [toggle], '自动翻页播放控件', 'down');
    await ui.tap('启动自动翻页并采集飞行动效', toggle, {
      ...steadyReader(mode), all: [...steadyReader(mode).all, ...capsuleState('自动翻页', true)], none: [auto],
      transition: [launch('autoPage'), { ...chapterAdvance('reader-chapter-local'),
        fromChapterIndex: current === SECOND_LOCAL_CHAPTER ? 1 : 2 }], filmstrip: true,
    });
    await waitAutoPageCountdown(ui, mode, 2, '等自动翻页倒计时重新开始，避开正在提交的翻页');
    await togglePlayback(ui, '自动翻页', mode);
    await waitAutoPageCountdown(ui, mode, 1, '核对继续自动翻页后的倒计时');
    await waitAutoPageCountdown(ui, mode, 2, '核对继续自动翻页后进入下一轮倒计时');
    await returnFromPlaybackCapsule(ui, mode, 'autoPage', '自动翻页', toggle);
    const pauseAction = { ...toggle, selected: 'true' };
    const inactiveToggle = { ...toggle, selected: 'false' };
    await ui.tap('暂停自动计时后验证手动切章', pauseAction, {
      route: 'reading', all: [auto, inactiveToggle, stop], modalOpen: true,
    });
    const chapterLabel = { type: 'Text', text: /测试编号 \d+$/u, within: controlTopBar };
    const chapterBefore = /测试编号 (\d+)$/u.exec(ui.value(chapterLabel) ?? '');
    if (!chapterBefore) ui.block('暂停后未取得当前本地章节编号');
    const chapterNumber = Number(chapterBefore[1]);
    const expectedChapterLabel = expectedChapter => ({
      ...chapterLabel,
      text: new RegExp(`测试编号 ${String(expectedChapter).padStart(2, '0')}$`, 'u'),
    });
    const chapterStayOpen = expectedChapter => ({
      route: 'reading',
      all: [auto, inactiveToggle, stopDisabled, expectedChapterLabel(expectedChapter)],
      none: [stop],
      modalOpen: true,
      transition: chapterAdvance('reader-chapter-local'),
    });
    await ui.tap('从自动翻页模块切换下一章并检查保留帧', next, {
      ...chapterStayOpen(chapterNumber + 1), filmstrip: true,
    });
    await ui.tap('从自动翻页模块切回上一章', previous, chapterStayOpen(chapterNumber));
    await ui.tap('再次启动自动翻页以独立验证停止操作', inactiveToggle, {
      ...steadyReader(mode), all: [...steadyReader(mode).all, ...capsuleState('自动翻页', true)], none: [auto],
    });
    await returnFromPlaybackCapsule(ui, mode, 'autoPage', '自动翻页', stop);
    await ui.tap('停止并核对自动翻页回到可启动状态', stop, {
      route: 'reading', all: [auto, inactiveToggle, stopDisabled], none: [stop], modalOpen: true,
      requiredRules: ['R14'], features: ['auto-page-transport'], screenCapture: true,
    });
  },

  async J11(ui) {
    const mode = await openLocalReader(ui);
    const changedTheme = enabled(`reader-control-theme-${ui.scheme() === 'night' ? 'day' : 'night'}`);
    await controls(ui, 'appearance', true);
    await ui.tap('切换并核对阅读纸面主题', changedTheme, {
      route: 'reading', all: [appearance, selected(changedTheme)], requiredRules: ['R14'], features: ['reading-appearance'],
    });
    const originalSlots = await revealFontReorderPair(ui);
    const originals = originalSlots.map(draggableFontCard);
    const reordered = originals.slice().reverse();
    const fontOrder = { route: 'reading', all: [appearance], modalOpen: true };
    const visibleFontOrder = { ...fontOrder, all: [appearance, appearanceFontGrid],
      requiredRules: ['R14'], features: ['reading-appearance-font-grid'] };
    await ui.wait(`核对内置字体初始顺序（${originalSlots.join(' → ')}）`, { ...visibleFontOrder, order: originals });
    await ui.drag('按住原生字体控件并拖到相邻插槽', originals[0], originals[1], {
      ...visibleFontOrder, order: reordered, screenCapture: true,
    });
    await ui.key('退出外观模块以验证字体顺序继续保留', 'Back', {
      route: 'reading', all: [entry('appearance')], none: [appearance],
    });
    await ui.tap('重新打开并定位字体列表', entry('appearance'), fontOrder);
    await revealFontReorderPair(ui, originalSlots);
    await ui.wait('确认重新打开后新字体顺序仍保存', { ...visibleFontOrder, order: reordered });
    await ui.drag('反向拖动还原初始字体顺序', originals[0], originals[1], { ...visibleFontOrder, order: originals });
    const increaseFontSize = { ...enabled('reader-control-appearance-metric-step-fontSize-plus'), type: 'Button', within: appearance };
    const decreaseFontSize = { ...enabled('reader-control-appearance-metric-step-fontSize-minus'), type: 'Button', within: appearance };
    const size = { id: 'reader-control-appearance-metric-value-fontSize', type: 'Text', within: appearance };
    const typography = { route: 'reading', all: [appearance, text('字号')] };
    const sizeRow = [...typography.all, size, increaseFontSize, decreaseFontSize];
    await reveal(ui, sizeRow, appearance, '外观面板', 'down');
    await ui.wait('核对字号读数与加减按钮在同一原生视口', { ...typography, all: sizeRow });
    const before = ui.value(size);
    if (before === undefined) ui.block('当前窗口未暴露可复核的字号数值');
    await ui.tap('调大字号并核对原生读数更新', increaseFontSize, {
      ...typography, all: [...typography.all, size, decreaseFontSize], none: [{ ...size, text: before }],
    });
    await ui.tap('还原字号并核对初始读数', decreaseFontSize, {
      ...typography, all: [...typography.all, increaseFontSize, { ...size, text: before }],
    });
    const moreAppearanceButton = enabled('reader-control-appearance-more');
    const appearanceDetails = id('reader-control-module-appearance-details');
    const typographyHeading = { ...text('排版'), within: appearanceDetails };
    const moreAppearance = { route: 'reading', all: [appearanceDetails, text('阅读样式')], modalOpen: true };
    await reveal(ui, moreAppearanceButton, appearance, '外观面板', 'down');
    await ui.tap('打开阅读样式更多排版', moreAppearanceButton, moreAppearance);
    await reveal(ui, typographyHeading, appearanceDetails, '更多排版');
    await ui.wait('核对更多阅读样式中的排版区', { ...moreAppearance, all: [...moreAppearance.all, typographyHeading] });
    await ui.key('关闭阅读样式更多排版并回到外观控制', 'Back', {
      route: 'reading', all: [appearance], none: [appearanceDetails],
    });
    await ui.key('关闭外观模块', 'Back', { route: 'reading', all: [entry('settings')] });
    await ui.key('关闭阅读控制', 'Back', steadyReader(mode));
    const other = mode === 'paged' ? 'continuous' : 'paged';
    const originalTurnOption = await setReadingMode(ui, other);
    await setReadingMode(ui, mode, originalTurnOption);
    await controls(ui, 'settings', true);
    const moreSettingsButton = enabled('reader-control-settings-more');
    const settingsDetails = id('reader-control-module-settings-details');
    await reveal(ui, moreSettingsButton, readerSettings, '阅读设置');
    await ui.tap('打开阅读更多设置', moreSettingsButton, {
      route: 'reading', all: [settingsDetails], modalOpen: true,
    });
    const statusBar = rowToggle('隐藏状态栏', settingsDetails);
    await reveal(ui, statusBar, settingsDetails, '阅读更多设置');
    const shown = ui.value(statusBar, 'checked');
    await ui.tap('切换沉浸状态栏并核对开关改变', statusBar, {
      route: 'reading', all: [{ ...statusBar, checked: shown === 'true' ? 'false' : 'true' }],
    });
    await ui.tap('恢复矩阵进入阅读时的状态栏设置', statusBar, {
      route: 'reading', all: [{ ...statusBar, checked: shown === 'true' ? 'true' : 'false' }],
    });
    await ui.key('关闭阅读更多设置并回到阅读设置控制', 'Back', {
      route: 'reading', all: [readerSettings], none: [settingsDetails],
    });
    const brightness = { ...enabled('reader-control-brightness-auto'), type: 'Button', clickable: 'true',
      within: id('reader-control-motion-dock') };
    const brightnessState = automatic => ({ ...brightness, selected: automatic ? 'true' : 'false' });
    await ui.key('返回阅读控制主页并核对亮度滑轨', 'Back', {
      route: 'reading', all: [moduleId('home'), brightness], none: [readerSettings],
    });
    const automatic = ui.has(brightnessState(true));
    if (!automatic && !ui.has(brightnessState(false))) ui.block('当前原生亮度控件未呈现可核对的模式');
    await ui.tap('切换亮度控制方式并验证回读', brightness, {
      route: 'reading', all: [brightnessState(!automatic)], none: [brightnessState(automatic)],
      requiredRules: ['R13'], screenCapture: true,
    });
    await ui.tap('恢复原亮度方式', brightness, {
      route: 'reading', all: [brightnessState(automatic)], none: [brightnessState(!automatic)],
    });
  },

  async J12(ui) {
    const mode = await openLocalReader(ui);
    await ui.tap('从正文打开阅读控制', readingStage, {
      route: 'reading', ...controlBudget.home,
      all: [enabled(/^reader-control-more(?:-short)?$/), ...controlBudget.home.all],
    });
    const fullMore = enabled('reader-control-more');
    const more = ui.has(fullMore) ? fullMore : enabled('reader-control-more-short');
    if (more === fullMore) {
      const topBar = id('reader-control-motion-topbar');
      const leading = { ...id('reader-control-topbar-leading'), within: topBar };
      const trailing = { ...id('reader-control-topbar-trailing'), within: topBar };
      const back = { ...enabled('reader-control-topbar-back'), type: 'Button', clickable: 'true', within: [leading, topBar] };
      const scopedMore = { ...more, within: trailing };
      await ui.wait('核对完整阅读顶栏中的返回与更多', { route: 'reading', all: [back, scopedMore] });
      const frames = { back: ui.visibleFrame(back), more: ui.visibleFrame(scopedMore),
        leading: ui.visibleFrame(leading), trailing: ui.visibleFrame(trailing), density: ui.density() };
      if (!readerTopBarEdgesAligned(frames)) {
        throw Error(`阅读顶栏原生动作尺寸或左右预留不一致 ${JSON.stringify(frames)}`);
      }
      ui.note('阅读顶栏原生动作对齐', frames);
    }
    const menu = id('reader-control-more-menu');
    const bookInfo = { ...action('书籍信息'), within: menu };
    await ui.tap('打开正文更多菜单', more, { route: 'reading', all: [menu, bookInfo], requiredRules: ['R9', 'R10'] });
    await ui.tap('正文 → 书籍信息，应以 push 打开详情', bookInfo, {
      route: 'detail', all: [text(LOCAL_TXT), readBook], requiredRules: ['R8', 'R12', 'R13'],
      // Keep PNG acquisition outside the native frame window on this VM.
      transition: [routeMotion('push', 'reader-detail'), surface('reader-detail')]
        .map(observation => ({ ...observation, route: 'detail' })), screenCapture: true,
    });
    if (ui.environment()?.reducedMotion) {
      ui.note('侧滑取消的适用范围', '减弱动效配置关闭交互式边缘预览，继续验证系统 Back 返回');
    } else {
      const coveredReader = { id: /^reader-source-trigger:.*"reader-body"\]$/u,
        enabled: 'false', clickable: 'false', hitTestBehavior: 'HitTestMode.None' };
      await ui.cancelEdgeBack('从原生窗口边缘短滑，在提交阈值前释放', {
        route: 'detail', all: [text(LOCAL_TXT), readBook, coveredReader],
        transition: [routeMotion('preview', 'reader-detail'), routeMotion('cancel', 'reader-detail')], screenCapture: true,
      });
    }
    await ui.key('详情 → Back 应以 pop 恢复原正文', 'Back', {
      ...steadyReader(mode), transition: routeMotion('pop', 'reader-detail'), screenCapture: true,
    });
    await openReadingDirectory(ui);
    await ui.key('阅读目录 → 阅读控制', 'Back', { route: 'reading', all: [readerDirectory], none: [readerDirectoryContent] });
    await ui.key('阅读控制 → 原正文', 'Back', steadyReader(mode));
    await ui.key('退出本地正文返回详情', 'Back', {
      route: 'detail',
      all: [
        { ...readBook, label: '继续阅读' },
        { id: 'reader-detail-reading-label', text: '正在阅读' },
        { id: 'reader-detail-reading-meta', text: /^第 [1-9]\d* \/ [1-9]\d* 章 · (?:<1|[1-9]\d*)%$/u },
      ],
      none: [
        { ...readBook, label: '开始阅读' },
        { id: 'reader-detail-reading-meta', text: /· 0%$/u },
      ],
    });
    await ui.key('回到书架以进入在线书正文', 'Back', bookshelfReady);
    await search(ui, SHELF_NOVEL, true);
    // The public online book can start at offset zero or retain a previous journey's position.
    // Opening and closing the source picker alone must never advance or reset that position.
    const meta = id('reader-detail-reading-meta');
    const onlinePosition = /^第 (?:1 \/ 2 章 · 0|[12] \/ 2 章 · (?:<1|[1-9]\d?|100))%$/u;
    const advancedPosition = /^第 2 \/ 2 章 · (?:<1|[1-9]\d?|100)%$/u;
    const readPosition = pattern => {
      const value = ui.value(meta);
      if (!pattern.test(value)) throw Error(`在线详情缺少唯一有效的章节与进度 ${value}`);
      return value;
    };
    const onlineDetail = (chapter, position) => ({
      route: 'detail', screenCapture: true,
      all: [text(SHELF_NOVEL), { ...readBook, label: '继续阅读' },
        { id: 'reader-detail-reading-label', text: '正在阅读' },
        { id: 'reader-detail-reading-title', text: chapter === 1 ? FIRST_REMOTE_CHAPTER : SECOND_REMOTE_CHAPTER },
        { ...meta, text: position }],
      none: [{ ...readBook, label: '开始阅读' }],
    });
    const onlineBody = chapter => ({
      route: 'reading', modalOpen: false,
      all: [readingStage, { text: chapter === 1 ? FIRST_REMOTE_CHAPTER : SECOND_REMOTE_CHAPTER, within: readingStage },
        { type: 'Text', text: new RegExp(`在线正文校验编号 ${chapter}。`, 'u'), within: readingStage }],
      none: [readerDirectoryContent, controlTopBar],
    });
    await ui.tap('从搜索结果打开在线书详情', searchRow(SHELF_NOVEL), {
      route: 'detail', all: [readBook, text(SHELF_NOVEL), { ...meta, text: onlinePosition }],
    });
    const before = readPosition(onlinePosition);
    const chapter = before.startsWith('第 2 ') ? 2 : 1;
    const chapterStart = onlineBody(chapter);
    const paragraph = number => ({ type: 'Text', text: new RegExp(`第 ${number} 段。`, 'u'), within: readingStage });
    // A resumed page can start below the title. The two chapters share the same
    // numbered paragraphs, so check the chapter independently in the control bar.
    const canResumeMidPage = before !== '第 1 / 2 章 · 0%';
    await ui.tap('进入在线书的真实正文', readBook, canResumeMidPage ? {
      ...chapterStart, all: [readingStage], any: [chapterStart.all[2], paragraph('[0-9]+')],
    } : chapterStart);
    const pageAnchor = ui.has(chapterStart.all[2]) ? undefined :
      Array.from({ length: 32 }, (_, i) => paragraph(i + 1)).find(target => ui.has(target));
    if (!pageAnchor && !ui.has(chapterStart.all[2])) throw Error('在线正文缺少可回读的段落锚点');
    const trigger = enabled(/^reader-source-trigger:.*"reader-control(?:-short)?"\]$/u);
    await ui.tap('显示在线书的换源入口', readingStage, {
      route: 'reading', all: [trigger, controlTitle(chapter === 1 ? FIRST_REMOTE_CHAPTER : SECOND_REMOTE_CHAPTER)],
    });
    await ui.tap('打开正文换源并核对正文仍在阅读路由', trigger, {
      route: 'reading', all: [switchClose], requiredRules: ['R9', 'R10'],
    });
    await ui.tap('关闭正文换源并恢复原触点', switchClose, { route: 'reading', all: [trigger], none: [switchClose] });
    await ui.key('收起换源后的阅读控制', 'Back', { route: 'reading', all: [readingStage], none: [trigger] });
    await ui.key('回到在线书详情', 'Back', onlineDetail(chapter, before));
    await ui.tap('重新进入在线正文以验证进度推进', readBook, pageAnchor ?
      { ...chapterStart, all: [readingStage, pageAnchor] } : chapterStart);
    const tree = { ...id('reader-control-directory-tree'), within: readerDirectoryContent };
    const selectChapter = async number => {
      const title = number === 1 ? FIRST_REMOTE_CHAPTER : SECOND_REMOTE_CHAPTER;
      const row = { text: title, within: [tree, { type: 'ListItem' }] };
      await controls(ui, 'directory');
      await ui.wait(`等待在线目录显示 ${title}`, { route: 'reading', all: [tree, row], modalOpen: true });
      await ui.tap(`选择 ${title} 并核对唯一正文`, row, { ...onlineBody(number), screenCapture: true });
    };
    const reopenFromDisk = async (number, position) => {
      await ui.coldRestart('冷重启后从书架重查在线进度', bookshelfHome);
      await search(ui, SHELF_NOVEL, true);
      await ui.tap('重开详情核对原进度', searchRow(SHELF_NOVEL), onlineDetail(number, position));
      await ui.tap('继续阅读应恢复原章正文', readBook, onlineBody(number));
    };
    if (chapter === 2) {
      // Read the first chapter back before advancing. Otherwise a stale second-chapter
      // record from a previous run could also satisfy both persistence checks below.
      await selectChapter(1);
      await ui.key('核对第一章起点已回写，排除沿用旧第二章进度', 'Back', onlineDetail(1, '第 1 / 2 章 · 0%'));
      await reopenFromDisk(1, '第 1 / 2 章 · 0%');
    }
    await selectChapter(2);
    await ui.key('推进到第二章后核对非零进度', 'Back', onlineDetail(2, advancedPosition));
    const advanced = readPosition(advancedPosition);
    ui.note('在线书进度前后对照', { before, advanced });
    await reopenFromDisk(2, advanced);
    await ui.key('回到详情确认续读位置仍保留', 'Back', onlineDetail(2, advanced));
    await ui.key('回到搜索', 'Back', { route: 'search', all: [searchField] });
    await ui.key('回到书架', 'Back', bookshelfHome);
    await revealShelfItem(ui, text(LOCAL_TXT));
    await ui.wait('核对退出在线正文后本地夹具依然在架', bookshelfReady);
    await openSettings(ui);
    await openLicenses(ui);
  },

  async J13(ui) {
    await openSettings(ui);
    const source = id('reader-source-content');
    const sourceList = { ...source, type: 'List' };
    const footer = id('reader-source-footer');
    const groups = id('reader-source-v9-groups');
    const imports = id('reader-source-v9-import');
    const more = { ...enabled(/^source-back:\d+:tools:header$/u), clickable: 'true' };
    const sourceName = text(/^(ReaderNovel[AB]|ReaderCatalogSourceAlpha)$/u);
    const batchMode = { ...enabled(/^source-back:\d+:tools:footer$/u), type: 'Button', clickable: 'true', within: footer };
    const importEntry = { ...enabled(/:import:footer$/u), within: footer };
    const cancelBatch = enabled('reader-source-batch-cancel');
    // HarmonyOS uitest dumpLayout omits accessibilityText on the icon button.
    const selectAll = { ...enabled('reader-source-batch-all'), type: 'Button' };
    const deselectAll = { ...enabled('reader-source-batch-all'), type: 'Button' };
    const batchOverflow = { ...enabled('reader-secondary-trailing-menu'), type: 'Button', clickable: 'true' };
    const deselectMenuItem = {
      type: 'Option', text: '取消全选', enabled: 'true', clickable: 'true', within: { type: 'Menu' },
    };
    const remove = { ...id('reader-source-batch-delete'), within: footer };
    const footerBudget = {
      route: 'source', all: [source, footer, batchMode, importEntry],
      none: [cancelBatch, remove], requiredRules: ['R12', 'R13'],
      r12Budget: { required: ['source.footerGeometry'], largeFont: 'source.footerFontBudget' },
      screenCapture: true,
    };
    await ui.tap('进入书源管理，核对公开书源', enabled('reader-settings-source-management'), {
      ...footerBudget, all: [...footerBudget.all, sourceName, more],
    });
    await ui.tap('展开书源分组选择器', enabled('reader-source-group-trigger'), {
      route: 'source', all: [id('reader-source-group-panel'), id('reader-source-group-search')],
      requiredRules: ['R9', 'R10', 'R14'], features: ['source-group-select'],
    });
    await ui.key('收起分组选择器并恢复原底栏', 'Back', { ...footerBudget, all: [...footerBudget.all, more] });
    const manage = enabled('reader-source-v9-open-groups');
    await ui.tap('打开书源更多操作', more, { route: 'source', all: [manage] });
    await ui.tap('进入分组管理', manage, {
      route: 'source', all: [groups, text('分组管理'), enabled('reader-source-v9-group-create')],
      transition: routeMotion('push', 'source-groups'), filmstrip: true,
    });
    const ungrouped = enabled('reader-source-v9-group-row-ungrouped');
    await ui.tap('核对未分组公开书源的真实成员', ungrouped, {
      route: 'source', all: [groups, sourceName], transition: routeMotion('push', 'source-group-detail'),
    });
    await ui.key('从分组详情返回分组页', 'Back', {
      route: 'source', all: [ungrouped], transition: routeMotion('pop', 'source-group-detail'),
    });
    await ui.key('从分组管理返回列表', 'Back', {
      route: 'source', all: [source, more], transition: routeMotion('pop', 'source-groups'), filmstrip: true,
    });
    const importOrigins = ['file', 'url', 'paste'].map(kind => enabled(`reader-source-v9-import-origin-${kind}`));
    await ui.tap('进入 V9 导入来源与解析步骤', importEntry, {
      route: 'source', all: [imports, text('导入书源'), ...importOrigins, selected(importOrigins[0]),
        enabled('reader-source-v9-import-file')],
      transition: routeMotion('push', 'source-import'), filmstrip: true,
    });
    const online = enabled('reader-source-v9-import-origin-url');
    const urlField = { type: 'TextInput', enabled: 'true', within: imports };
    const parse = enabled('reader-source-v9-import-parse');
    const review = id('reader-source-v9-import-review');
    const importedSource = 'ReaderJourneyImportV9';
    await ui.tap('选择在线链接导入', online, {
      route: 'source', all: [imports, urlField, selected(online)],
      none: [parse, selected(importOrigins[0]), enabled('reader-source-v9-import-file')],
    });
    await ui.inputSourceUrl('填写限定的公开 V9 样本链接', urlField, {
      route: 'source', all: [imports, urlField], none: [id('reader-source-v9-import-parse')], keyboardVisible: true,
    });
    await ui.key('结束链接编辑并恢复下一步', 'Back', {
      route: 'source', all: [imports, urlField, parse], keyboardVisible: false, requiredRules: ['R8'],
    });
    const commit = enabled('reader-source-v9-import-commit');
    await ui.tap('经原业务解析并核对独立样本的预览', parse, {
      route: 'source', all: [review, text('静态校验 · 共 1 项'), commit],
      requiredRules: ['R12', 'R14'], features: ['source-v9-import-review'], screenCapture: true,
    });
    await ui.tap('提交独立样本，核对导入结果', commit, {
      route: 'source', all: [id('reader-source-v9-import-result'), enabled('reader-source-v9-import-return')],
      none: [commit], screenCapture: true,
    });
    await ui.tap('回到书源列表并等待新源读取完成', enabled('reader-source-v9-import-return'), {
      route: 'source', all: [source, more, sourceName, text(importedSource)], none: [imports],
      transition: routeMotion('pop', 'source-import'), filmstrip: true,
    });
    const switchSource = { type: 'Toggle', enabled: 'true',
      id: /^reader-toggle:source-back:\d+:https:\/\/v9-import\.reader-journeys\.invalid:\d+$/u };
    const check = { type: 'Button', enabled: 'true', clickable: 'true',
      id: 'reader-source-check:https://v9-import.reader-journeys.invalid',
      within: { type: 'ListItem', nearestContaining: switchSource } };
    await ui.tap('打开新导入书源的检测', check, {
      route: 'source', all: [text('书源检测报告'), text(importedSource)], requiredRules: ['R9', 'R10'],
    });
    if (ui.has({ ...enabled('reader-source-v9-check-run'), within: sourceCheckReport })) {
      await checkPublicSourceReport(ui, '仅检测受控公开样本并核对状态', importedSource);
    } else {
      ui.defer('触发新源的可用性检测', '当前检测面板未暴露启用的开始检测按钮');
    }
    await ui.tap('关闭检测面板，保留导入源', closeSourceCheck, {
      route: 'source', modalOpen: false, all: [source], none: [sourceCheckReport],
    });
    await reveal(ui, switchSource, sourceList, '关闭报告后的书源列表');
    if (!ui.has(switchSource)) await reveal(ui, switchSource, sourceList, '关闭报告后的书源列表', 'down');
    await ui.wait('重新定位关闭报告后保留的导入源', {
      route: 'source', modalOpen: false, all: [source, text(importedSource), switchSource], none: [sourceCheckReport],
    });
    const original = ui.value(switchSource, 'checked') ?? ui.value(switchSource, 'selected');
    const state = ui.value(switchSource, 'checked') === undefined ? 'selected' : 'checked';
    if (!['true', 'false'].includes(String(original))) ui.block('导入源未提供可验证的原生启用状态');
    const reversed = String(original) === 'true' ? 'false' : 'true';
    await ui.tap('切换新源启用状态并等待写入回读', switchSource, { route: 'source', all: [{ ...switchSource, [state]: reversed }] });
    await ui.tap('恢复新源原启用状态', switchSource, { route: 'source', all: [{ ...switchSource, [state]: original }] });
    const item = enabled('reader-source-batch-row:https://v9-import.reader-journeys.invalid');
    const batchBudget = {
      route: 'source', all: [source, footer, cancelBatch], none: [batchMode, importEntry],
      requiredRules: ['R12', 'R13'], screenCapture: true,
      r12Budget: { required: ['source.batchFooterGeometry'], largeFont: 'source.footerFontBudget' },
    };
    const emptyCount = text('已选 0 项');
    const deleteDisabled = { ...remove, enabled: 'false' };
    const deleteSelected = { ...remove, enabled: 'true' };
    await ui.tap('进入批量管理，核对顶栏选框与单行悬浮胶囊底栏', batchMode, {
      ...batchBudget, all: [...batchBudget.all, selectAll, deleteDisabled, emptyCount],
    });
    await reveal(ui, item, sourceList, '未选中的独立样本');
    const initialSelectionFields = ['checked', 'selected'].filter(field => ui.value(item, field) === 'false');
    if (!initialSelectionFields.length) ui.block('独立样本没有可核对的原生未选中状态');
    await ui.tap('全选可见书源，核对取消与删除入口均可用', selectAll, {
      ...batchBudget, all: [...batchBudget.all, deleteSelected],
      any: [deselectAll, batchOverflow], none: [...batchBudget.none, deselectMenuItem],
    });
    const allSelectedCount = text(/^已选 [1-9]\d* 项$/u);
    await reveal(ui, item, sourceList, '书源批量列表');
    await ui.wait('核对全选已选择全部可见书源', {
      ...batchBudget, all: [...batchBudget.all, allSelectedCount, item, deleteSelected],
    });
    const selectionField = initialSelectionFields.find(field => ui.value(item, field) === 'true');
    if (!selectionField) ui.block('独立样本没有同一原生字段的未选中到已选中变化');
    const selectedItem = { ...item, [selectionField]: 'true' };
    const unselectedItem = { ...item, [selectionField]: 'false' };
    const cancellation = ui.has(deselectAll) ? deselectAll : deselectMenuItem;
    if (cancellation === deselectMenuItem) {
      await ui.tap('打开标题栏更多操作并核对取消全选', batchOverflow, {
        route: 'source', all: [deselectMenuItem], screenCapture: true,
      });
    }
    await ui.tap('取消全选，核对独立样本已取消选中', cancellation, {
      ...batchBudget, all: [...batchBudget.all, selectAll, unselectedItem, emptyCount, deleteDisabled],
      none: [...batchBudget.none, deselectMenuItem],
    });
    const oneSelectedCount = text('已选 1 项');
    await ui.tap('选定独立样本，核对计数和原生删除按钮', item, {
      ...batchBudget, all: [...batchBudget.all, selectedItem, deleteSelected, oneSelectedCount],
    });
    const batchCheck = { ...enabled('reader-source-batch-check'), within: footer };
    const reportName = { ...text(importedSource), within: sourceCheckReport };
    await ui.tap('打开批量检查任务，核对检测对象为独立样本', batchCheck, {
      route: 'source', all: [sourceCheckReport, reportName, sourceCheckAction('开始检测')],
      none: [sourceCheckAction('重新检测')],
      requiredRules: ['R9', 'R10'],
    });
    await checkPublicSourceReport(ui, '运行所选公开样本的批量检查并核对回执', importedSource);
    await ui.tap('关闭批量检查并核对原选择仍保留', closeSourceCheck, {
      ...batchBudget, all: [...batchBudget.all, selectedItem, deleteSelected, oneSelectedCount],
      modalOpen: false, none: [...batchBudget.none, sourceCheckReport],
    });
    const deleteDialog = id('reader-source-delete-dialog');
    const confirmDeleteSource = { ...action('删除'), within: deleteDialog };
    await ui.tap('打开删除确认，要求只有一个公开样本', deleteSelected, {
      route: 'source', modalOpen: true, all: [{ ...text(/^确定删除所选 1 个书源/u), within: deleteDialog }, confirmDeleteSource],
      requiredRules: ['R9', 'R10'],
    });
    await ui.tap('删除独立样本并核对原始书源仍保留', confirmDeleteSource, {
      route: 'source', modalOpen: false, all: [source, sourceName, cancelBatch], none: [deleteDialog, item, text(importedSource)],
    });
    await ui.wait('核对批量删除只移除一个书源并清空选择', {
      ...batchBudget, all: [...batchBudget.all, emptyCount, selectAll, deleteDisabled], modalOpen: false,
    });
    await ui.tap('退出批量管理并核对原底栏和书源', cancelBatch, {
      ...footerBudget, all: [...footerBudget.all, sourceName], none: [...footerBudget.none, item, text(importedSource)],
    });
  },

  async J14(ui) {
    const mode = await openLocalReader(ui);
    const selection = { text: /[^\s]{8,}/u, type: 'Text',
      within: [mode === 'paged' ? activePage : stageMode(mode)], first: true };
    if (ui.has(selection)) {
      await ui.longPress('长按已绘制正文以核对原生选文菜单', selection, {
        route: 'reading', all: [{ text: '复制' }, { text: '分享' }], screenCapture: true,
      });
      await ui.share('从原生选文菜单打开系统分享并返回正文', { text: '分享' }, {
        ...steadyReader(mode), none: [text('复制')],
      });
    } else {
      ui.defer('选中文本并核对原生操作菜单', '当前正文未向远端布局转储暴露可操作段落');
    }
    await ui.key('退出正文，核对书籍分享入口', 'Back', { route: 'detail', all: [readBook] });
    const detailMoreTrigger = enabled(/^reader-source-trigger:.*"detail-more"\]$/u);
    const detailMoreSheet = id('reader-detail-more-sheet');
    const copy = enabled('reader-detail-share-copy');
    await ui.tap('打开详情更多面板核对分享及原文件入口', detailMoreTrigger, {
      route: 'detail',
      all: [detailMoreSheet, enabled('reader-detail-share-book'), copy, enabled('reader-detail-share-file')],
      requiredRules: ['R9', 'R10'], screenCapture: true,
    });
    await ui.share('打开并从原生分享面板返回详情', enabled('reader-detail-share-book'), { route: 'detail', all: [readBook] });
    await ui.key('离开详情返回书架', 'Back', bookshelfReady);
    await openSettings(ui);
    const backup = label('备份与同步');
    const localRecoveryPanel = id('reader-local-recovery-panel');
    const exportAction = { ...label('立即备份'), within: localRecoveryPanel };
    const restoreAction = { ...label('恢复备份'), within: localRecoveryPanel };
    const passphrase = id(/^reader-editable-target:\d+:reader-recovery-passphrase$/u);
    const repeated = id(/^reader-editable-target:\d+:reader-recovery-passphrase-confirm$/u);
    const exportConfirm = action('确认备份');
    const inspectConfirm = action('确认');
    const credentials = 'ReaderPublicJourney14';
    const openBackup = { route: 'sync', all: [exportAction, restoreAction] };
    await reveal(ui, backup, settingsScroll, '设置首页');
    await ui.tap('打开备份与同步', backup, openBackup);
    await ui.tap('核对加密导出默认支持留空并可直接备份', exportAction, {
      route: 'sync', all: [passphrase, action('取消'), exportConfirm], none: [repeated],
      requiredRules: ['R9', 'R10', 'R13'], transition: surface('dialog'), filmstrip: true,
    });
    await ui.input('输入固定公开夹具口令后要求复输确认', passphrase, credentials, {
      route: 'sync', all: [repeated], none: [exportConfirm],
    });
    await ui.input('复输口令后仅允许确认导出', repeated, credentials, { route: 'sync', all: [exportConfirm] });
    await ui.tap('导出真实加密归档，核对回读结果', exportConfirm, {
      ...openBackup, all: [restoreAction, text(/^恢复包已导出。/u)], screenCapture: true,
    });
    await ui.tap('核对选择加密备份文件后才弹出解锁口令框', restoreAction, {
      route: 'sync', all: [passphrase, action('取消')], none: [inspectConfirm], requiredRules: ['R9', 'R10', 'R13'],
    });
    await ui.input('输入不同的公开口令用于校验失败', passphrase, 'ReaderPublicWrong14', { route: 'sync', all: [inspectConfirm] });
    await ui.tap('拒绝错误口令，禁止进入恢复预览', inspectConfirm, {
      ...openBackup, all: [restoreAction, text('恢复包未通过校验，请核对口令与文件完整性。')],
      none: [text(/恢复包校验完成/u)], screenCapture: true,
    });
    await ui.key('从备份页回到设置首页', 'Back', settingsHome);
    await ui.tap('打开书架以建立恢复前差异', tab('bookshelf'), bookshelfReady);
    await search(ui, NEW_NOVEL, false);
    await ui.tap('打开归档时尚未入架的公开样本', searchRow(NEW_NOVEL), { route: 'detail', all: [addBook] });
    await ui.tap('归档后将公开样本加入书架', addBook, { route: 'detail', all: [removeBook], none: [addBook] });
    await ui.key('返回搜索并核对归档后的新状态', 'Back', {
      route: 'search', all: [{ ...text('已在书架'), within: searchRow(NEW_NOVEL) }],
    });
    await ui.key('返回有新增样本的书架', 'Back', bookshelfReady);
    await revealShelfItem(ui, text(NEW_NOVEL));
    await ui.wait('核对新增样本出现在书架', { route: 'bookshelf', all: [searchEntry, text(NEW_NOVEL)] });
    await openSettings(ui);
    await reveal(ui, backup, settingsScroll, '设置首页');
    await ui.tap('重新打开备份与同步', backup, openBackup);
    await ui.tap('重新选择同一隔离归档', restoreAction, { route: 'sync', all: [passphrase] });
    await ui.input('输入正确口令到原生密码字段', passphrase, credentials, { route: 'sync', all: [inspectConfirm] });
    await ui.tap('核对正确口令能完成真实归档检验', inspectConfirm, {
      route: 'sync', all: [text(/恢复包校验完成/u), action('恢复…')], screenCapture: true,
    });
    const restoreConfirm = action('确认恢复');
    await ui.tap('恢复预览 → 核对替换警告', action('恢复…'), {
      route: 'sync', all: [text('恢复本地阅读库'), restoreConfirm], requiredRules: ['R9', 'R10', 'R13'],
    });
    await ui.tap('应用隔离备份并核对恢复完成回执', restoreConfirm, {
      ...openBackup, all: [restoreAction, text(/^阅读库已恢复。/u)], screenCapture: true,
    });
    await ui.key('从恢复页返回设置首页', 'Back', settingsHome);
    await ui.tap('从设置切回恢复后的书架', tab('bookshelf'), {
      route: 'bookshelf', all: [searchEntry], none: [text(NEW_NOVEL)], modalOpen: false,
    });
    if (!ui.has(text(LOCAL_TXT))) {
      await ui.tap('回到书架顶部核对恢复后的本地条目', tab('bookshelf'), {
        ...bookshelfReady, none: [text(NEW_NOVEL)],
      });
    } else {
      await ui.wait('核对恢复后的书架已撤销归档后新增书', {
        ...bookshelfReady, none: [text(NEW_NOVEL)],
      });
    }
    await revealShelfItem(ui, text(SHELF_NOVEL));
    await ui.wait('核对恢复后原书架样本仍在且新增书已撤销', {
      route: 'bookshelf', all: [searchEntry, text(SHELF_NOVEL)], none: [text(NEW_NOVEL)], modalOpen: false,
    });
    if (!ui.has(text(LOCAL_TXT))) {
      await ui.tap('返回书架顶部以核对异常文件拒绝', tab('bookshelf'), {
        ...bookshelfReady, none: [text(NEW_NOVEL)],
      });
    }
    await ui.openInvalidBook('通过原生系统打开队列拒绝异常 EPUB', {
      route: 'bookshelf', all: [text('文件损坏或格式不支持，请换文件')], none: [readingStage], screenCapture: true,
    });
    await ui.wait('异常文件没有新增条目或开启阅读', {
      ...bookshelfReady, none: [readingStage, text(NEW_NOVEL)],
    });
    ui.externalCoverage('系统备份文档提供方的界面与授权', '本旅程把真实恢复包绑定到隔离 VM 夹具的文档路径');
    ui.externalCoverage('系统分享接收方完成交付', '本旅程只在真正的系统分享面板上验证打开与取消');
  },
};

export const sourceSwitchJourneys = {
  async 'J2-reader'(ui) {
    await openShelfNovelDetail(ui);
    const bodyA = id(/^reader-source-trigger:.*novel-a\.reader-journeys\.invalid.*"reader-body"\]$/u);
    const bodyB = id(/^reader-source-trigger:.*novel-b\.reader-journeys\.invalid.*"reader-body"\]$/u);
    const readerSwitch = enabled(/^reader-source-trigger:.*novel-a\.reader-journeys\.invalid.*"reader-control(?:-short)?"\]$/u);
    await ui.tap('从未换源的详情进入原源正文', readBook, {
      route: 'reading', all: [readingStage, bodyA, { ...text(FIRST_REMOTE_CHAPTER), within: readingStage }],
      modalOpen: false,
    });
    await ensureReadingMode(ui);
    await ui.tap('点正文打开真实阅读控制', readingStage, {
      route: 'reading', all: [readerSwitch, homeModule],
    });
    await ui.tap('从阅读控制打开换源抽屉', readerSwitch, {
      route: 'reading', all: [switchClose, switchCandidateList], modalOpen: true,
    });
    await reveal(ui, switchCandidateB, switchCandidateList, '阅读换源候选');
    const [, scopeId, attachment] = switchDrawerIdentity(ui);
    const progress = { type: 'Stack', id: new RegExp(`^reader-source-progress:${scopeId}:${attachment}:0(?::status)?$`, 'u') };
    const noInline = [id(/^reader-source-detail-switching:/u)];
    const stage = ui.visibleFrame(readingStage);
    await ui.tap('在阅读页发起换源并核对原抽屉交接到全屏等待', switchCandidateB, {
      route: 'reading', all: [progress, { type: 'Text', text: '正在切换书源', within: progress },
        { type: 'Text', text: 'ReaderNovelB', within: progress }], none: [switchClose, switchDrawer],
      requireObserved: [progress], forbidObserved: noInline, modalOpen: true, screenCapture: true,
    });
    const frame = ui.visibleFrame(progress);
    if (!stage || !frame || frame[0] > stage[0] + 2 || frame[1] > stage[1] + 2 ||
        frame[2] < stage[2] - 2 || frame[3] < stage[3] - 2) {
      throw Error(`换源等待未全屏覆盖正文 ${JSON.stringify({ stage, frame })}`);
    }
    ui.note('核对换源等待全屏覆盖正文', { stage, frame });
    await ui.wait('等待结束后核对新源正文和完成提醒', {
      route: 'reading', all: [readingStage, bodyB, text('书源已切换'),
        { ...text(FIRST_REMOTE_CHAPTER), within: readingStage },
        { ...text('ReaderNovelB 验证正文 1。'), within: readingStage }],
      forbidObserved: noInline,
      none: [switchClose, id(/^reader-source-progress:/u)], modalOpen: false, screenCapture: true,
    });
    await ui.key('退出阅读并核查新书源及首章进度真实可读', 'Back', {
      route: 'detail', all: [sourceB, removeBook, currentSourceName('ReaderNovelB'),
        { id: 'reader-detail-reading-title', text: FIRST_REMOTE_CHAPTER }],
      none: [switchClose], modalOpen: false, screenCapture: true,
    });
  },

  async 'J2-picker'(ui) {
    await openShelfNovelDetail(ui);
    const refresh = { ...enabled(/^reader-source-discovery-action:/u), within: switchDrawer };
    const searching = { ...text(/^\d+\/\d+ · 已找到 \d+ 个书源$/u), within: switchDrawer };
    const stop = { ...refresh, label: '停止' };
    const recheck = { ...refresh, label: '重查' };
    const pickerOpen = { route: 'detail', all: [switchClose], modalOpen: true };
    await ui.tap('打开详情换源并核对顶栏重查动作', switchSource, {
      ...pickerOpen, all: [switchClose, recheck],
    });
    const frame = ui.visibleFrame(recheck);
    const density = ui.density();
    if (ui.environment()?.fontScale === 1) {
      if (frame === undefined || !(density > 0) || Math.abs(frame[3] - frame[1] - 32 * density) > 2) {
        throw Error('未观察到 32vp 的换源顶栏重查按钮');
      }
      ui.note('核对重查的 32vp 原生高度', { frame, density });
    }
    await ui.tap('点顶栏重查并确认真的重新开始查找', recheck, {
      ...pickerOpen, all: [switchClose, stop, searching], none: [recheck], screenCapture: true,
    });
    await ui.tap('点顶栏停止并核对重查恢复为可用', stop, {
      ...pickerOpen, all: [switchClose, recheck], none: [stop, searching], screenCapture: true,
    });
    await ui.tap('停止后再次点顶栏重查并观察实际查找', recheck, {
      ...pickerOpen, all: [switchClose, stop, searching], none: [recheck], screenCapture: true,
    });
    await ui.tap('查找中点关闭并立即恢复详情可操作', switchClose, {
      route: 'detail', all: [sourceA, switchSource, readBook, removeBook], none: [switchClose],
      modalOpen: false, screenCapture: true,
    });
    ui.externalCoverage('空态和失败态重查、unknown 禁重查', '等待能命中对应真实状态的隔离夹具');
  },
};

const FULL_MATRIX_DIMENSIONS = ['material', 'motion', 'scheme', 'readingMode', 'fontScale', 'window'];
const NON_READING_MODE_DIMENSIONS = ['material', 'motion', 'scheme', 'fontScale', 'window'];
export const journeySupportedDimensions = {
  J1: NON_READING_MODE_DIMENSIONS,
  J2: FULL_MATRIX_DIMENSIONS,
  'J2-reader': FULL_MATRIX_DIMENSIONS,
  'J2-picker': NON_READING_MODE_DIMENSIONS,
  J3: NON_READING_MODE_DIMENSIONS,
  J4: FULL_MATRIX_DIMENSIONS,
  J5: NON_READING_MODE_DIMENSIONS,
  J6: NON_READING_MODE_DIMENSIONS,
  J7: NON_READING_MODE_DIMENSIONS,
  J8: FULL_MATRIX_DIMENSIONS,
  J9: FULL_MATRIX_DIMENSIONS,
  J10: FULL_MATRIX_DIMENSIONS,
  J11: FULL_MATRIX_DIMENSIONS,
  J12: FULL_MATRIX_DIMENSIONS,
  J13: NON_READING_MODE_DIMENSIONS,
  J14: FULL_MATRIX_DIMENSIONS,
};
