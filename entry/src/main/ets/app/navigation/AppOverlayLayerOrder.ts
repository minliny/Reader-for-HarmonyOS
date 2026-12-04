export type AppOverlayVisualLayerId =
  | 'feedback'
  | 'bookshelfGroup'
  | 'bookshelfImport'
  | 'jsonImport'
  | 'sourceSwitch'
  | 'toast';

export type AppOverlayBackLayerId =
  | 'bookRemoval'
  | 'mangaSelection'
  | 'sourceSwitch'
  | 'jsonImport'
  | 'bookshelfImport'
  | 'bookshelfGroup';

export interface AppOverlayLayerSpec {
  readonly id: AppOverlayVisualLayerId;
  readonly zIndex: number;
  /** Back interception order within this visual layer from bottom to top. */
  readonly backLayers: readonly AppOverlayBackLayerId[];
}

/** Single declaration table driving both AppOverlayHost visual zIndex and ReaderNavigation.dispatchBack order. */
export const APP_OVERLAY_LAYERS: readonly AppOverlayLayerSpec[] = [
  { id: 'feedback', zIndex: 1, backLayers: [] },
  { id: 'bookshelfGroup', zIndex: 2, backLayers: ['bookshelfGroup'] },
  { id: 'bookshelfImport', zIndex: 3, backLayers: ['bookshelfImport'] },
  { id: 'jsonImport', zIndex: 4, backLayers: ['jsonImport'] },
  { id: 'sourceSwitch', zIndex: 5, backLayers: ['sourceSwitch', 'mangaSelection'] },
  { id: 'toast', zIndex: 10, backLayers: [] },
];

export function appOverlayZIndex(id: AppOverlayVisualLayerId): number {
  for (const layer of APP_OVERLAY_LAYERS) {
    if (layer.id === id) return layer.zIndex;
  }
  return 0;
}

function buildOverlayBackOrder(): readonly AppOverlayBackLayerId[] {
  const ordered: AppOverlayBackLayerId[] = ['bookRemoval'];
  const sorted = [...APP_OVERLAY_LAYERS].sort((a: AppOverlayLayerSpec, b: AppOverlayLayerSpec): number => b.zIndex - a.zIndex);
  for (const layer of sorted) {
    for (let i = layer.backLayers.length - 1; i >= 0; i--) {
      ordered.push(layer.backLayers[i]);
    }
  }
  return ordered;
}

export const APP_OVERLAY_BACK_ORDER: readonly AppOverlayBackLayerId[] = buildOverlayBackOrder();
