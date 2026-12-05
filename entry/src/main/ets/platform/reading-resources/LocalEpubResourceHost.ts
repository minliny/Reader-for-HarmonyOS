import type common from '@ohos.app.ability.common';
import util from '@ohos.util';
import { readLocalEpubEntryAsync } from '@reader/core-harmony';
import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import { ReadingBodyImageHost, type ReadingBodyImagePayload } from './ReadingBodyImageHost';
import { assertOperationCurrent, statIfPresent, MAX_READING_IMAGE_BYTES } from './ReadingImageDiskCache';

const EPUB = 'reader-local-epub://';
const MOBI = 'reader-local-mobi://';
const BOOK_TOKEN_LIMIT = 96;
const ENTRY_TOKEN_LIMIT = 8192;
interface LocalImageLocator { hash: string; entry: string; }

export class LocalEpubResourceHost {
  private context: common.UIAbilityContext;
  constructor(context: common.UIAbilityContext) { this.context = context; }

  attachAbilityContext(context: common.UIAbilityContext): void {
    this.context = context;
  }

  async load(value: string, admitted?: () => boolean): Promise<ReadingBodyImagePayload> {
    assertOperationCurrent(admitted);
    const locator = this.parse(value);
    return ReadingBodyImageHost.instance.loadResource(value, current => this.read(locator, current), admitted);
  }

  private async read(locator: LocalImageLocator, current: () => boolean): Promise<Uint8Array> {
    assertOperationCurrent(current);
    const base = `${readerHostFilesDirectory(this.context.filesDir)}/reader-import/books/${locator.hash}`;
    for (const path of [`${base}.source`, `${base}.epub`]) {
      if (!(await statIfPresent(path))?.isFile()) continue;
      assertOperationCurrent(current);
      const bytes = await readLocalEpubEntryAsync(path, locator.entry, MAX_READING_IMAGE_BYTES);
      assertOperationCurrent(current);
      return bytes;
    }
    throw new Error('local EPUB source asset is unavailable; re-import is required');
  }

  private parse(value: string): LocalImageLocator {
    if (value.length > EPUB.length + BOOK_TOKEN_LIMIT + ENTRY_TOKEN_LIMIT + 1)
      throw new Error('local EPUB image locator exceeds its path limit');
    const scheme = value.startsWith(MOBI) ? MOBI : EPUB;
    if (!value.startsWith(scheme)) throw new Error('local EPUB image locator uses an unsupported scheme');
    const tokens = value.slice(scheme.length).split('/');
    if (tokens.length !== 2 || !tokens[0] || !tokens[1] || tokens[0].length > BOOK_TOKEN_LIMIT || tokens[1].length > ENTRY_TOKEN_LIMIT)
      throw new Error('local EPUB image locator is malformed');
    const decoder = util.TextDecoder.create('utf-8', { fatal: true, ignoreBOM: true });
    const base64 = new util.Base64Helper();
    const identity = /^local:([0-9a-f]{64})$/.exec(decoder.decodeToString(base64.decodeSync(tokens[0], util.Type.BASIC_URL_SAFE)));
    if (identity === null) throw new Error('local EPUB image locator has an invalid book identity');
    const entry = decoder.decodeToString(base64.decodeSync(tokens[1], util.Type.BASIC_URL_SAFE));
    if (!entry || entry.length > 2048 || entry.includes('\\') || entry.includes('\u0000') ||
      entry.split('/').some(segment => segment === '' || segment === '.' || segment === '..'))
      throw new Error('local EPUB image locator has an unsafe archive path');
    return { hash: identity[1], entry };
  }
}
