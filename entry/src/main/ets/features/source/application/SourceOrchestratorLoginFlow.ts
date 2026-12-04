import { errorMessageOf } from '../../../common/ErrorMessage';
import type { CommitConfirmationKind } from '../../../app/ReaderOperationFacts';
import type {
  BookSource,
  SourceCheckOutcome,
  SourceDefinitionSnapshot,
  SourceLoginInspection,
} from '../../../common/SourceContracts';
import type {
  SourceCheckCapture,
  SourceLoginError,
  SourceManagementStatusKind,
} from './SourceOrchestratorTypes';
import type { SourceOrchestratorLogger } from './SourceOrchestratorMutations';
import { observeSourceRowLoginControl } from './SourceOrchestratorVerification';

export interface SourceLoginFlowContext {
  presentationIdentity: string | undefined;
  isCurrentSession(session: number): boolean;
  isCurrentCheck(capture: SourceCheckCapture): boolean;
  validateSourceCheck(capture: SourceCheckCapture, expected?: SourceDefinitionSnapshot): Promise<SourceDefinitionSnapshot | undefined>;
  inspectLogin(sourceId: string, current: () => boolean): Promise<SourceLoginInspection>;
  beginLoginForm(inspection: SourceLoginInspection): void;
  setCheckProjection(id: string, state: 'unchecked' | 'checking' | 'passed' | 'failed', levels: string[], message: string): void;
  isOriginalBlocked(): boolean;
  receiptConfirmation(): CommitConfirmationKind | undefined;
  openSourceLogin(
    sourceId: string,
    loginUrl: string,
    sourceName: string,
    current: () => boolean,
    clearReport: () => Promise<boolean>,
  ): Promise<void>;
  clearLoginReport(capture: SourceCheckCapture): Promise<boolean>;
  checkSource(sourceId: string, current: () => boolean): Promise<SourceCheckOutcome>;
  applySourceCheckOutcome(outcome: SourceCheckOutcome, capture: SourceCheckCapture, checkedAtMs: number, completedLogin: boolean): boolean;
  publishSourceCheckFailure(capture: SourceCheckCapture, state: 'unchecked' | 'failed', message: string): Promise<void>;
  publishStatus(kind: SourceManagementStatusKind, message: string): void;
  deleteCheckIfMatches(id: string, capture: SourceCheckCapture): void;
  logger: SourceOrchestratorLogger;
}

export async function runSourceLoginFlow(
  ctx: SourceLoginFlowContext,
  source: BookSource,
  loginUrl: string,
  session: number,
  capture: SourceCheckCapture,
): Promise<void> {
  try {
    const definition = await ctx.validateSourceCheck(capture);
    if (definition === undefined) return;
    const inspection = await ctx.inspectLogin(source.sourceId, (): boolean => ctx.isCurrentCheck(capture));
    if (!ctx.isCurrentCheck(capture)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    if (inspection.mode === 'form') {
      ctx.beginLoginForm(inspection);
      ctx.setCheckProjection(source.sourceId, 'checking', [], '请填写登录信息并提交');
      return;
    }
    if (inspection.mode === 'none') throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
    const effectiveLoginUrl = inspection.loginUrl ?? loginUrl;
    if (ctx.isCurrentSession(session)) {
      observeSourceRowLoginControl(
        ctx.presentationIdentity,
        source,
        loginUrl,
        ctx.isOriginalBlocked(),
        ctx.receiptConfirmation(),
      );
    }
    await ctx.openSourceLogin(
      source.sourceId,
      effectiveLoginUrl,
      source.name,
      (): boolean => ctx.isCurrentCheck(capture),
      (): Promise<boolean> => ctx.clearLoginReport(capture),
    );
    if (await ctx.validateSourceCheck(capture, definition) === undefined) return;
    const outcome = await ctx.checkSource(
      source.sourceId,
      (): boolean => ctx.isCurrentCheck(capture),
    );
    if (await ctx.validateSourceCheck(capture, definition) !== undefined) {
      ctx.applySourceCheckOutcome(outcome, capture, Date.now(), true);
    }
  } catch (error) {
    const code = (error as SourceLoginError | undefined)?.code;
    const detail = errorMessageOf(error);
    const message = code === 'CANCELLED' || detail === 'SOURCE_LOGIN_SESSION_RETIRED'
      ? '登录 / 验证已取消'
      : detail === 'SOURCE_LOGIN_COOKIE_CLEAR_FAILED'
        ? '未能清除登录态，请重新打开登录页后重试'
        : `登录 / 验证失败：${detail}`;
    await ctx.publishSourceCheckFailure(capture, 'unchecked', message);
    if (code !== 'CANCELLED' && detail !== 'SOURCE_LOGIN_SESSION_RETIRED' && ctx.isCurrentCheck(capture)) {
      ctx.publishStatus('warning', message);
    }
    ctx.logger.warn(`Source login/challenge ended without completion: sourceId=${source.sourceId} err=${detail}`);
  } finally {
    ctx.deleteCheckIfMatches(source.sourceId, capture);
  }
}
