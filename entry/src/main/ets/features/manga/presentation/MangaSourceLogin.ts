import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { SourceGateway } from '../../source/application/SourceGateway';
import type { SourceLoginSubmission } from '../../source/application/SourceGateway';
import { SourceLoginSession, type SourceLoginFormState } from '../../source/application/SourceLoginSession';

export interface MangaSourceLoginScene {
  owner?: ReaderRuntimeOwner;
  sourceId?: string;
  navigation: number;
  mounting: number;
  readerIdentity: string;
  chapterRequest: number;
  foreground: boolean;
  route: string;
  sessionActive: boolean;
  contentKind: string;
  sourceSwitchVisible: boolean;
  candidateVisible: boolean;
}

/** The original Host owns the web surface and cookie session. The manga
 * opening controls whether that surface still belongs to the current reader. */
export class MangaSourceLogin {
  private opening: boolean = false;
  private readonly loginSession: SourceLoginSession = new SourceLoginSession();

  async inspect(owner: ReaderRuntimeOwner, sourceId: string, current: () => boolean): Promise<SourceLoginFormState> {
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    const inspection = await new SourceGateway(owner).inspectLogin(sourceId, current);
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    return this.loginSession.begin(inspection);
  }

  updateFormValue(sourceId: string, generation: number, name: string, value: string): SourceLoginFormState {
    return this.loginSession.setValue(sourceId, generation, name, value);
  }

  async submitForm(owner: ReaderRuntimeOwner, sourceId: string, generation: number, action: string | undefined,
    current: () => boolean): Promise<SourceLoginSubmission> {
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    const gateway = new SourceGateway(owner);
    const values = this.loginSession.beginSubmit(sourceId, generation);
    try {
      const result = await gateway.submitLogin(sourceId, values, action, undefined, current);
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      owner.rememberSourceLoginState(sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      if (result.request !== undefined) await owner.executeSourceLoginRequest(result.request, current);
      return result;
    } finally {
      if (this.loginSession.isCurrent(sourceId, generation)) this.loginSession.finishSubmit(sourceId, generation);
    }
  }

  openCurrent(read: () => MangaSourceLoginScene): Promise<void> {
    const opening = read(), owner = opening.owner, sourceId = opening.sourceId;
    if (owner === undefined || sourceId === undefined) return Promise.reject(new Error('MANGA_SESSION_CANCELLED'));
    return this.open(owner, sourceId, (): boolean => {
      const current = read();
      return current.owner === owner && current.navigation === opening.navigation &&
        current.mounting === opening.mounting && current.readerIdentity === opening.readerIdentity &&
        current.chapterRequest === opening.chapterRequest && current.foreground && current.route === 'reading' &&
        current.sessionActive && current.contentKind === 'manga' &&
        !current.sourceSwitchVisible && !current.candidateVisible;
    });
  }

  async open(owner: ReaderRuntimeOwner, sourceId: string, current: () => boolean): Promise<void> {
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    if (this.opening) throw new Error('MANGA_LOGIN_IN_PROGRESS');
    this.opening = true;
    try {
      const gateway = new SourceGateway(owner);
      const sources = await gateway.loadSourcesForIds([sourceId], current);
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      const source = sources.find(candidate => candidate.sourceId === sourceId);
      if (source === undefined || !source.enabled) {
        throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
      }
      const inspection = await gateway.inspectLogin(sourceId, current);
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      if (inspection.mode === 'form') {
        this.loginSession.begin(inspection);
        throw new Error('MANGA_SOURCE_LOGIN_FORM_REQUIRED');
      }
      const loginUrl = inspection.loginUrl ?? source.loginUrl;
      if (inspection.mode !== 'webview' || loginUrl === undefined || loginUrl.trim().length === 0) {
        throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
      }
      await owner.openSourceLogin(source.sourceId, loginUrl, source.name, current, async (): Promise<boolean> => {
        return (await gateway.clearSourceCheckReports([source.sourceId], current)).supported;
      });
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    } catch (error) {
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      throw error;
    } finally {
      this.opening = false;
    }
  }
}
