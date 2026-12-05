export type ReaderReplaceQuickGatewayErrorCode =
  | 'invalidInput'
  | 'invalidResponse'
  | 'identityMismatch'
  | 'commandFailed';

export class ReaderReplaceQuickGatewayError extends Error {
  readonly code: ReaderReplaceQuickGatewayErrorCode;
  readonly writeUncertain: boolean;

  constructor(code: ReaderReplaceQuickGatewayErrorCode, message: string, writeUncertain: boolean = false) {
    super(message);
    this.name = 'ReaderReplaceQuickGatewayError';
    this.code = code;
    this.writeUncertain = writeUncertain;
  }
}

export class ReaderControlReplaceGatewayError extends ReaderReplaceQuickGatewayError {
  constructor(message: string, writeUncertain: boolean = false) {
    super('commandFailed', message, writeUncertain);
    this.name = 'ReaderControlReplaceGatewayError';
  }
}

export class ReaderReplacePreview {
  sourceId: string;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  before: string;
  after: string;
  changed: boolean;
  truncated: boolean;
  storedRuleCount: number;
  enabledRuleCount: number;

  constructor(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    chapterTitle: string,
    before: string,
    after: string,
    changed: boolean,
    truncated: boolean,
    storedRuleCount: number,
    enabledRuleCount: number,
  ) {
    this.sourceId = sourceId;
    this.bookId = bookId;
    this.chapterIndex = chapterIndex;
    this.chapterTitle = chapterTitle;
    this.before = before;
    this.after = after;
    this.changed = changed;
    this.truncated = truncated;
    this.storedRuleCount = storedRuleCount;
    this.enabledRuleCount = enabledRuleCount;
  }
}
