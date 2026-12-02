import { BUILD_MODE_NAME, DEBUG } from '../../../../build/default/generated/profile/default/BuildProfile';

export { BUILD_MODE_NAME, DEBUG };
export const READER_BUILD_DEBUG: boolean = DEBUG;
export const READER_BUILD_MODE_NAME: string = BUILD_MODE_NAME;

export function isReaderDebugBuild(): boolean {
  return DEBUG && BUILD_MODE_NAME === 'debug';
}
