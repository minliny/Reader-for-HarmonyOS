export type ReaderTtsConfigCardPhase = 'choices' | 'manage' | 'delete';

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
  readonly bodyHeight: number;
  readonly actionsHeight: number;
  readonly listMaxHeight: number;
  readonly headerSlotReserved: boolean;
  readonly actionsSlotReserved: boolean;
}

export const READER_TTS_CONFIG_CARD_MAX_WIDTH = 364;
export const READER_TTS_CONFIG_CARD_EDGE_GAP = 24;
export const READER_TTS_CONFIG_CARD_PADDING = 16;
export const READER_TTS_CONFIG_CARD_GAP = 10;
export const READER_TTS_CONFIG_CARD_MIN_BODY_HEIGHT = 44;
export const READER_TTS_CONFIG_CARD_BODY_BUDGET = 420;
export const READER_TTS_CONFIG_RECOVERY_SLOT_HEIGHT = 56;
export const READER_TTS_CONFIG_MESSAGE_SLOT_HEIGHT = 48;
export const READER_TTS_CONFIG_ACTION_HEIGHT = 44;
export const READER_TTS_CONFIG_ACTION_LINE_HEIGHT = 20;

function readableScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

function finitePositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** One fixed card frame serves choices, manager and delete confirmation. The
 * header, notice, message and action slots never collapse when their content
 * appears or disappears, so the card budget only follows the viewport. */
export function resolveReaderTtsConfigCardLayout(input: ReaderTtsConfigCardLayoutInput): ReaderTtsConfigCardLayout {
  const phase: ReaderTtsConfigCardPhase = input.phase ?? 'choices';
  const scale = readableScale(input.fontScale);
  const viewportWidth = finitePositive(input.viewportWidth, 390);
  const viewportHeight = finitePositive(input.viewportHeight, 600);
  const width = Math.max(1, Math.min(viewportWidth - READER_TTS_CONFIG_CARD_EDGE_GAP, READER_TTS_CONFIG_CARD_MAX_WIDTH));
  const headerHeight = Math.max(32, Math.ceil(22 * scale)) + 4 + 1;
  const recoverySlotHeight = Math.ceil(READER_TTS_CONFIG_RECOVERY_SLOT_HEIGHT * scale);
  const messageSlotHeight = Math.ceil(READER_TTS_CONFIG_MESSAGE_SLOT_HEIGHT * scale);
  const actionsHeight = Math.ceil(READER_TTS_CONFIG_ACTION_HEIGHT +
    READER_TTS_CONFIG_ACTION_LINE_HEIGHT * Math.max(0, scale - 1));
  const chrome = 2 * READER_TTS_CONFIG_CARD_PADDING + headerHeight + recoverySlotHeight + messageSlotHeight +
    actionsHeight + 4 * READER_TTS_CONFIG_CARD_GAP;
  const bodyHeight = Math.max(READER_TTS_CONFIG_CARD_MIN_BODY_HEIGHT,
    Math.min(READER_TTS_CONFIG_CARD_BODY_BUDGET, Math.floor(viewportHeight - chrome)));
  return {
    phase,
    width,
    height: chrome + bodyHeight,
    padding: READER_TTS_CONFIG_CARD_PADDING,
    gap: READER_TTS_CONFIG_CARD_GAP,
    headerHeight,
    recoverySlotHeight,
    messageSlotHeight,
    bodyHeight,
    actionsHeight,
    listMaxHeight: bodyHeight,
    headerSlotReserved: true,
    actionsSlotReserved: true,
  };
}

export function resolveReaderTtsConfigCardPhaseLayout(input: ReaderTtsConfigCardLayoutInput): ReaderTtsConfigCardLayout {
  return resolveReaderTtsConfigCardLayout(input);
}
