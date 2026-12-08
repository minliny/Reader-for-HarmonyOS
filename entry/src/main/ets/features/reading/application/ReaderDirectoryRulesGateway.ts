import { decodeReaderDirectoryPage, type ReaderDirectoryNavigationNode } from './ReaderDirectoryNavigation';
import type { JsonObject } from '@reader/core-harmony';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { RulesMutationOwner, type RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';

const DIRECTORY_PREVIEW_LIMIT = 256;

export interface ReaderDirectoryRulesPreviewProof {
  structureRevision: string;
  navigationRevision: string;
}

export interface ReaderDirectoryRulesPreview {
  bookId: string;
  proof: ReaderDirectoryRulesPreviewProof;
  nodeCount: number;
  readableChapterCount: number;
  nodes: ReaderDirectoryNavigationNode[];
}
interface PreviewContext { preview: ReaderDirectoryRulesPreview; rules: string; }

/** Per-book TXT hierarchy keeps Core's original parser/publication authority.
 * The existing rule owner retains its one full original intent and exact ACK;
 * current rules or a successful preview never acknowledge an earlier apply. */
export class ReaderDirectoryRulesGateway {
  private readonly runtime: ReaderRuntimeOwner;
  private previewGeneration: number = 0;
  private previewContext: PreviewContext | undefined = undefined;
  constructor(runtime: ReaderRuntimeOwner) {
    this.runtime = runtime;
  }
  supportsPreview(): boolean { return this.runtime.supportsCoreCapability('rules.mutation.directory-rules.v1'); }
  currentPreview(): ReaderDirectoryRulesPreview | undefined { return this.previewContext?.preview; }
  releasePreview(): void {
    this.previewGeneration += 1;
    this.previewContext = undefined;
  }
  private decodePreview(data: JsonObject, bookId: string): ReaderDirectoryRulesPreview {
    const structureRevision = data['structureRevision'];
    const navigationRevision = data['navigationRevision'];
    if (typeof structureRevision !== 'string' || structureRevision.length === 0 || structureRevision.length > 256 ||
      typeof navigationRevision !== 'string' || navigationRevision.length === 0 || navigationRevision.length > 256 ||
      structureRevision !== navigationRevision) {
      throw new Error('preview identity invalid');
    }
    const rawNodes = data['nodes'];
    if (data['status'] !== 'ready' || data['sourceId'] !== 'local' || data['bookId'] !== bookId ||
      !Array.isArray(rawNodes) || rawNodes.length > DIRECTORY_PREVIEW_LIMIT ||
      !Number.isSafeInteger(data['nodeCount']) || (data['nodeCount'] as number) < 0 || (data['nodeCount'] as number) > 50000 ||
      !Number.isSafeInteger(data['readableChapterCount']) || (data['readableChapterCount'] as number) < 0) {
      throw new Error('preview range invalid');
    }
    const proof: ReaderDirectoryRulesPreviewProof = { structureRevision, navigationRevision };
    const decoded = decodeReaderDirectoryPage(
      { viewId: navigationRevision, visibleTotal: rawNodes.length, nodes: rawNodes, nextOffset: undefined },
      navigationRevision,
      0,
    );
    return {
      bookId,
      proof,
      nodeCount: data['nodeCount'] as number,
      readableChapterCount: data['readableChapterCount'] as number,
      nodes: decoded.nodes,
    };
  }
  private owner(): RulesMutationOwner { return RulesMutationOwner.forRuntime(this.runtime); }
  snapshot(): RulesMutationSnapshot { return this.owner().snapshot(); }
  ownsRuntime(): boolean { try { return ReaderRuntimeOwner.isCurrent(this.runtime); } catch (_) { return false; } }
  supportsApply(): boolean { return this.runtime.supportsCoreCapability('rules.mutation.directory-rules.v1'); }
  private current(admission: () => boolean): boolean { return this.ownsRuntime() && admission(); }

  async read(bookId: string, admission: () => boolean): Promise<JsonObject> {
    const event = await this.runtime.request('reading.directory.rules.get.v2', { sourceId: 'local', bookId },
      { canDispatch: (): boolean => this.current(admission), shouldCancel: (): boolean => !this.current(admission) });
    return event.data;
  }
  async prepare(bookId: string, admission: () => boolean): Promise<JsonObject> {
    const event = await this.runtime.request('reading.directory.rules.prepare.v2', { sourceId: 'local', bookId },
      { canDispatch: (): boolean => this.current(admission), shouldCancel: (): boolean => !this.current(admission) });
    return event.data;
  }
  async preview(bookId: string, rules: JsonObject[], admission: () => boolean): Promise<JsonObject> {
    this.releasePreview();
    if (!this.supportsPreview()) throw new Error('当前版本暂不支持完整目录预览');
    const generation = this.previewGeneration;
    const current = (): boolean => generation === this.previewGeneration && this.current(admission);
    const event = await this.runtime.request('reading.directory.rules.preview.v2', { sourceId: 'local', bookId, rules },
      { canDispatch: current, shouldCancel: (): boolean => !current() });
    if (!current()) throw new Error('preview owner retired');
    if (event.data['status'] !== 'ready') return event.data;
    this.previewContext = { preview: this.decodePreview(event.data, bookId), rules: JSON.stringify(rules) };
    return event.data;
  }
  async apply(bookId: string, rules: JsonObject[], admission: () => boolean): Promise<JsonObject> {
    if (!this.supportsApply()) throw new Error('当前版本暂不支持应用此目录规则');
    const context = this.previewContext;
    if (context === undefined || context.preview.bookId !== bookId || context.rules !== JSON.stringify(rules)) {
      throw new Error('请重新预览当前规则后应用');
    }
    const params: JsonObject = { sourceId: 'local', bookId, rules };
    const expectedRevision = context.preview.proof.navigationRevision;
    return this.owner().run('本书目录层级规则', admission, async (request, confirmed): Promise<JsonObject> => {
      const event = await request('reading.directory.rules.apply.v2', params);
      this.qualify('reading.directory.rules.apply.v2', params, event.data, expectedRevision);
      confirmed();
      return event.data;
    });
  }
  async inspect(admission: () => boolean, operationId?: string): Promise<RulesMutationSnapshot> {
    return this.owner().recoverOriginal(admission, (method: string, params: JsonObject, data: JsonObject): void => {
      if (method === 'reading.directory.rules.apply.v2') this.qualify(method, params, data);
    }, false, 'directory-rules', undefined, operationId, undefined, true);
  }
  async continueOriginal(bookId: string, operationId: string, admission: () => boolean): Promise<RulesMutationSnapshot> {
    return this.owner().recoverOriginal(admission,
      (method: string, params: JsonObject, data: JsonObject): void => this.qualify(method, params, data),
      true, 'directory-rules', undefined, operationId,
      (method: string, params: JsonObject): boolean => method === 'reading.directory.rules.apply.v2' &&
        params['sourceId'] === 'local' && params['bookId'] === bookId);
  }
  private qualify(method: string, params: JsonObject, data: JsonObject, expectedNavigationRevision?: string): void {
    if (method !== 'reading.directory.rules.apply.v2' || data['status'] !== 'ready' ||
      data['sourceId'] !== 'local' || data['bookId'] !== params['bookId'] ||
      typeof data['navigationRevision'] !== 'string' || data['navigationRevision'] !== data['structureRevision'] ||
      !Number.isSafeInteger(data['nodeCount']) || (data['nodeCount'] as number) < 0 ||
      !Number.isSafeInteger(data['readableChapterCount']) || (data['readableChapterCount'] as number) < 0 ||
      !Array.isArray(data['nodes']) ||
      (expectedNavigationRevision !== undefined && expectedNavigationRevision !== data['navigationRevision'])) {
      throw new Error('本书目录规则结果与预览不符，请重新核对');
    }
  }
}
