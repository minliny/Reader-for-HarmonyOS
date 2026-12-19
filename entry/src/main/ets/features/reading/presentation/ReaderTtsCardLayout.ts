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

/** The choices and manager cards only reserve the header and the notice or
 * message regions that actually have content. The list is capped by a body
 * budget and by the viewport, so the card height always fits the viewport and
 * short lists stay compact instead of forcing a fixed frame. */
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
  const chromeHeight = 2 * READER_TTS_CONFIG_CARD_PADDING + headerHeight + recoverySlotHeight +
    messageSlotHeight + (1 + noticeSections) * READER_TTS_CONFIG_CARD_GAP;
  const availableBodyHeight = Math.max(0, Math.floor(viewportHeight - chromeHeight));
  const listMaxHeight = Math.min(READER_TTS_CONFIG_CARD_BODY_BUDGET, availableBodyHeight);
  return {
    phase,
    width,
    height: Math.min(viewportHeight, chromeHeight + listMaxHeight),
    padding: READER_TTS_CONFIG_CARD_PADDING,
    gap: READER_TTS_CONFIG_CARD_GAP,
    headerHeight,
    recoverySlotHeight,
    messageSlotHeight,
    chromeHeight,
    listMaxHeight,
  };
}
