import type { ReadingGatewayImage } from '../../reading/application/ReadingFlowContracts';

export interface MangaTileRequest { ordinal: number; tileIndex: number; }
export interface MangaTile { ordinal: number; tileIndex: number; image?: ReadingGatewayImage; error?: string; }
export interface MangaPageGeometry { width: number; height: number; tileHeight: number; }
