export { copyReaderSelection, copyReaderShareText } from '../../../platform/clipboard/ReaderClipboardHost';
export {
  subscribeReaderHoldingHand,
  type ReaderHoldingHandSubscriptionStatus,
} from '../../../platform/interaction/HarmonyReaderGrip';
export {
  HarmonySmartGestureHost,
  ReaderSmartGestureShortcut,
} from '../../../platform/interaction/HarmonySmartGestureHost';
export { readerHardwareKeyboardShortcut } from '../../../platform/interaction/ReaderHardwareKeyboard';
export {
  ReaderDocumentSaveHost,
  type ReaderDocumentSaveResult,
} from '../../../platform/share/ReaderDocumentSaveHost';
export {
  createReaderShareCopy,
  READER_QUOTE_CARD_MAX_BYTES,
  ReaderSystemShareHost,
  removeReaderShareCopy,
} from '../../../platform/share/ReaderSystemShareHost';
export { ReaderTtsCredentialStore } from '../../../platform/tts/ReaderTtsCredentialStore';
