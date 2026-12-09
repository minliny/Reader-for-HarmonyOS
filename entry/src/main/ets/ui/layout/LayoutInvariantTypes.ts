export type LayoutInvariantRule = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9' | 'R10' | 'R11' | 'R12' | 'R13' | 'R14';
export type LayoutAuditPlacement = 'center' | 'bottom-center' | 'side-end' | 'anchor' | 'anchor-overlap';

export interface LayoutInvariantRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutInvariantSurfaceHint {
  placement: LayoutAuditPlacement;
  anchor?: LayoutInvariantRect;
  viewport?: LayoutInvariantRect;
  dialog?: boolean;
  windowEdge?: boolean;
  contentMeasured?: boolean;
  nativeDismiss?: boolean;
  nativePopupBubble?: boolean;
}

export interface LayoutInvariantViolation {
  rule: LayoutInvariantRule;
  nodeId: string;
  detail: string;
}
