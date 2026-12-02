import type { SourceVerificationOpening } from './SourceManagementVerification';

export interface SourceTextLayoutScope {
  owner: SourceVerificationOpening;
  textProjectionRevision: number;
  filterRevision: number;
  readGeneration: number;
  windowRevision: number;
  widthVp: number;
  heightVp: number;
  density: number;
  systemFontScale: number;
  fontScale: number;
  rowAnchor: number;
}
