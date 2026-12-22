export type ReaderTtsConfigCardPhase = 'choices' | 'manage';

export interface ReaderTtsConfigCardLayoutInput {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly fontScale: number;
  readonly phase?: ReaderTtsConfigCardPhase;
  readonly recoveryVisible?: boolean;
  readonly messageVisible?: boolean;
}

export interface ReaderTtsConfigCardLayout {
  readonly phase: ReaderTtsConfigCardPhase;
  readonly width: number;
  readonly height: number;
  readonly padding: number;
  readonly gap: number;
  readonly headerHeight: number;
  readonly recoverySlotHeight: number;
  readonly messageSlotHeight: number;
  readonly chromeHeight: number;
  readonly listMaxHeight: number;
}

export const READER_TTS_CONFIG_CARD_MAX_WIDTH = 364;
export const READER_TTS_CONFIG_CARD_EDGE_GAP = 24;
export const READER_TTS_CONFIG_CARD_PADDING = 16;
export const READER_TTS_CONFIG_CARD_GAP = 10;
export const READER_TTS_CONFIG_CARD_BODY_BUDGET = 420;
export const READER_TTS_CONFIG_RECOVERY_SLOT_HEIGHT = 56;
export const READER_TTS_CONFIG_MESSAGE_SLOT_HEIGHT = 48;
export const READER_TTS_CONFIG_HEADER_LINE_HEIGHT = 22;

function readableScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

function finitePositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Choices, recovery and status share one scroll viewport below the header.
 * The notice estimates raise the body budget when those rows are present.
 * Their contents can grow inside the list without reducing its viewport to zero. */
export function resolveReaderTtsConfigCardLayout(input: ReaderTtsConfigCardLayoutInput): ReaderTtsConfigCardLayout {
  const phase: ReaderTtsConfigCardPhase = input.phase ?? 'choices';
  const scale = readableScale(input.fontScale);
  const viewportWidth = finitePositive(input.viewportWidth, 390);
  const viewportHeight = finitePositive(input.viewportHeight, 600);
  const width = Math.max(1, Math.min(viewportWidth - READER_TTS_CONFIG_CARD_EDGE_GAP, READER_TTS_CONFIG_CARD_MAX_WIDTH));
  const headerHeight = Math.max(32, Math.ceil(READER_TTS_CONFIG_HEADER_LINE_HEIGHT * scale)) + 4 + 1;
  const recoverySlotHeight = input.recoveryVisible === true
    ? Math.ceil(READER_TTS_CONFIG_RECOVERY_SLOT_HEIGHT * scale) : 0;
  const messageSlotHeight = input.messageVisible === true
    ? Math.ceil(READER_TTS_CONFIG_MESSAGE_SLOT_HEIGHT * scale) : 0;
  const noticeSections = (recoverySlotHeight > 0 ? 1 : 0) + (messageSlotHeight > 0 ? 1 : 0);
  const chromeHeight = 2 * READER_TTS_CONFIG_CARD_PADDING + headerHeight + READER_TTS_CONFIG_CARD_GAP;
  const bodyBudget = READER_TTS_CONFIG_CARD_BODY_BUDGET + recoverySlotHeight + messageSlotHeight +
    noticeSections * READER_TTS_CONFIG_CARD_GAP;
  const availableBodyHeight = Math.max(0, Math.floor(viewportHeight - chromeHeight));
  const minBodyHeight = Math.min(bodyBudget, Math.ceil(120 * scale));
  const outerScrollFallback = availableBodyHeight < minBodyHeight;
  const listMaxHeight = outerScrollFallback ? minBodyHeight : Math.min(bodyBudget, availableBodyHeight);
  return {
    phase,
    width,
    height: outerScrollFallback ? chromeHeight + listMaxHeight : Math.min(viewportHeight, chromeHeight + listMaxHeight),
    padding: READER_TTS_CONFIG_CARD_PADDING,
    gap: READER_TTS_CONFIG_CARD_GAP,
    headerHeight,
    recoverySlotHeight,
    messageSlotHeight,
    chromeHeight,
    listMaxHeight,
  };
}
