import { Font } from '@ohos.arkui.UIContext';
import { fileIo } from '@kit.CoreFileKit';
import { loadReaderFontChecked, markReaderFontFallbackReady, readerFontLoadReady } from '../platform/ReaderFontLoadHost';
import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  READER_FONT_INTER,
  READER_FONT_HARMONYOS_SANS,
  READER_FONT_LXGW_WENKAI_LITE,
  READER_FONT_LXGW_WENKAI_GB_LITE,
  READER_FONT_NOTO_SANS_SC,
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_550,
  READER_FONT_NOTO_SANS_SC_UI_600,
  READER_FONT_NOTO_SANS_SC_UI_650,
  READER_FONT_NOTO_SANS_SC_UI_900,
  READER_FONT_NOTO_SERIF_SC_BOLD,
  READER_FONT_NOTO_SERIF_SC_REGULAR,
  READER_FONT_SARASA_MONO_SC,
  READER_FONT_ZHUQUE_FANGSONG,
} from './ReaderFontFamilies.ts';

let sandboxFontsDir: string | undefined;
let userImportedFontsDir: string | undefined;

export function configureReaderFontsRoot(filesDir: string): void {
  if (!filesDir) return;
  const trimmed = filesDir.endsWith('/') ? filesDir.slice(0, -1) : filesDir;
  sandboxFontsDir = `${trimmed}/fonts`;
  userImportedFontsDir = `${trimmed}/user-fonts`;
}

function bundledFontSource(family: string): Resource | undefined {
  if (family === READER_FONT_INTER) return $rawfile('InterVariable.ttf');
  if (family === READER_FONT_NOTO_SANS_SC_UI_900) return $rawfile('ReaderMangaSans900.otf');
  return undefined;
}

function externalFontFileName(family: string): string | undefined {
  if (family === READER_FONT_NOTO_SERIF_SC_BOLD) return 'NotoSerifSC-Bold.ttf';
  if (family === READER_FONT_NOTO_SERIF_SC_REGULAR) return 'NotoSerifSC-Regular.ttf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_REGULAR) return 'NotoSansSC-UIRegular.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_550) return 'ReaderMangaSans550.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_600) return 'ReaderMangaSans600.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_650) return 'ReaderMangaSans650.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_MEDIUM) return 'NotoSansSC-UIMedium.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_BOLD) return 'NotoSansSC-UIBold.otf';
  if (family === READER_FONT_NOTO_SANS_SC) return 'NotoSansSC-VF.otf';
  if (family === READER_FONT_LXGW_WENKAI_LITE) return 'LXGWWenKaiLite-Regular.ttf';
  if (family === READER_FONT_LXGW_WENKAI_GB_LITE) return 'LXGWWenKaiGBLite-Regular.ttf';
  if (family === READER_FONT_ZHUQUE_FANGSONG) return 'ZhuqueFangsong-Regular.ttf';
  if (family === READER_FONT_SARASA_MONO_SC) return 'SarasaMonoSC-Regular.ttf';
  return undefined;
}

function resolveSandboxFontUri(fileName: string): string | undefined {
  const candidates: string[] = [];
  if (sandboxFontsDir !== undefined) candidates.push(`${sandboxFontsDir}/${fileName}`);
  if (userImportedFontsDir !== undefined) candidates.push(`${userImportedFontsDir}/${fileName}`);
  for (const path of candidates) {
    try {
      if (fileIo.accessSync(path)) return `file://${path}`;
    } catch { /* Probe next directory or fall back to system HarmonyOS Sans. */ }
  }
  return undefined;
}

function externalFontFileName(family: string): string | undefined {
  if (family === READER_FONT_NOTO_SERIF_SC_BOLD) return 'NotoSerifSC-Bold.ttf';
  if (family === READER_FONT_NOTO_SERIF_SC_REGULAR) return 'NotoSerifSC-Regular.ttf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_REGULAR) return 'NotoSansSC-UIRegular.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_550) return 'ReaderMangaSans550.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_600) return 'ReaderMangaSans600.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_650) return 'ReaderMangaSans650.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_MEDIUM) return 'NotoSansSC-UIMedium.otf';
  if (family === READER_FONT_NOTO_SANS_SC_UI_BOLD) return 'NotoSansSC-UIBold.otf';
  if (family === READER_FONT_NOTO_SANS_SC) return 'NotoSansSC-VF.otf';
  if (family === READER_FONT_LXGW_WENKAI_LITE) return 'LXGWWenKaiLite-Regular.ttf';
  if (family === READER_FONT_LXGW_WENKAI_GB_LITE) return 'LXGWWenKaiGBLite-Regular.ttf';
  if (family === READER_FONT_ZHUQUE_FANGSONG) return 'ZhuqueFangsong-Regular.ttf';
  if (family === READER_FONT_SARASA_MONO_SC) return 'SarasaMonoSC-Regular.ttf';
  return undefined;
}

function resolveSandboxFontUri(fileName: string): string | undefined {
  const candidates: string[] = [];
  if (sandboxFontsDir !== undefined) candidates.push(`${sandboxFontsDir}/${fileName}`);
  if (userImportedFontsDir !== undefined) candidates.push(`${userImportedFontsDir}/${fileName}`);
  for (const path of candidates) {
    try {
      if (fileIo.accessSync(path)) return `file://${path}`;
    } catch { /* Probe next directory or fall back to system HarmonyOS Sans. */ }
  }
  return undefined;
}

export { registerVerifiedFontPackUriResolver };

/** Called by startup/configuration before admitting a new layout. System
 * families need no file load; bundled faces load from rawfile and optional CJK
 * faces load from sandbox files/fonts/ with graceful fallback to HarmonyOS Sans. */
export function prepareReaderFontFamily(family: string): Promise<void> {
  const bundled = bundledFontSource(family);
  if (bundled !== undefined) return loadReaderFontChecked(family, bundled);
  const externalFile = externalFontFileName(family);
  if (externalFile === undefined) return Promise.resolve();
  const uri = resolveSandboxFontUri(externalFile);
  if (uri === undefined) {
    markReaderFontFallbackReady(family);
    return Promise.resolve();
  }
  return loadReaderFontChecked(family, uri).catch((error: Error): void => {
    reportFontFailure(error);
    markReaderFontFallbackReady(family);
  });
}

/** First-build admission must not mistake a submitted/custom font for ready.
 * Only the platform default needs no checked file-load receipt. */
export function readerFontFamilyReady(family: string): boolean {
  return family === READER_FONT_HARMONYOS_SANS || readerFontLoadReady(family);
}

const READER_UI_FONT_FAMILIES: string[] = [
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
];
const READER_SHELF_FONT_FAMILIES: string[] = [READER_FONT_NOTO_SANS_SC,
  ...READER_UI_FONT_FAMILIES, READER_FONT_NOTO_SANS_SC_UI_600, READER_FONT_NOTO_SERIF_SC_BOLD];
const READER_SOURCE_SWITCH_FONT_FAMILIES: string[] = [...READER_UI_FONT_FAMILIES];

export function prepareMangaSheetFonts(progress?: (family: string, phase: string) => void): Promise<boolean> {
  return Promise.all(READER_UI_FONT_FAMILIES.map((family: string): Promise<void> => {
    if (progress === undefined) return prepareReaderFontFamily(family);
    progress(family, 'begin');
    return prepareReaderFontFamily(family).then((): void => {
      progress(family, 'resolve');
    }, (error: Error): void => {
      progress(family, 'reject');
      throw error;
    });
  })).then((): boolean =>
    READER_UI_FONT_FAMILIES.every((family: string): boolean => readerFontFamilyReady(family)));
}

/** The shared download demo uses checked static UI 400/500/700 faces. Its
 * first text build must wait for every receipt; registering a family in the
 * background does not authorize rendering with a fallback face. */
export function sharedDownloadFontsReady(): boolean {
  return READER_UI_FONT_FAMILIES.every((family: string): boolean => readerFontFamilyReady(family));
}

export function prepareSharedDownloadFonts(): Promise<boolean> {
  return Promise.all(READER_UI_FONT_FAMILIES.map((family: string): Promise<void> =>
    prepareReaderFontFamily(family))).then((): boolean => sharedDownloadFontsReady());
}

/** Initial shelf and application UI use these three checked static faces. */
export function prepareReaderShelfFonts(): Promise<void> {
  return Promise.all(READER_SHELF_FONT_FAMILIES
    .map((family: string): Promise<void> => prepareReaderFontFamily(family))).then((): void => {});
}

export function sourceSwitchNovelFontsReady(): boolean {
  return READER_SOURCE_SWITCH_FONT_FAMILIES.every((family: string): boolean => readerFontFamilyReady(family));
}

export function prepareSourceSwitchNovelFonts(): Promise<boolean> {
  return Promise.all(READER_SOURCE_SWITCH_FONT_FAMILIES.map((family: string): Promise<void> =>
    prepareReaderFontFamily(family)))
    .then((): boolean => sourceSwitchNovelFontsReady())
    .catch((error: Error): boolean => { reportFontFailure(error); return false; });
}

export function prepareReaderFonts(): Promise<void> {
  return Promise.all([
    prepareReaderShelfFonts(),
    prepareReaderFontFamily(READER_FONT_NOTO_SERIF_SC_REGULAR),
  ]).then((): void => {});
}

function reportFontFailure(error: Error): void {
  hilog.warn(0x5244, 'Reader', 'Font preparation failed: %{private}s', error.message);
}

/** Compatibility entry for presentation-only pages. Startup owns readiness;
 * remounts merely reuse the same completed receipt, never register again. */
export function registerReaderFonts(_font: Font): void {
  void prepareReaderFonts().catch(reportFontFailure);
}

/** Initial shelf components must not start reader-only font loads while ArkUI
 * is building the first shelf frame. */
export function registerReaderShelfFonts(_font: Font): void {
  void prepareReaderShelfFonts().catch(reportFontFailure);
}

export function readerRegisteredFontFamily(_font: Font, family: string): string {
  void prepareReaderFontFamily(family).catch(reportFontFailure);
  return family;
}
