import deviceInfo from '@ohos.deviceInfo';
import lazy { uiMaterial } from '@kit.ArkUI';
import lazy { hdsMaterial } from '@kit.UIDesignKit';
import {
  harmonyDistributionSupportsApi24, probeHarmonyCapabilities, readHarmonyDistributionVersion,
  type ReaderHarmonyCapabilities, type ReaderHarmonyMaterialLevel, type ReaderNativeNavigationMaterial,
} from './HarmonyCapabilityPolicy';

let capabilities: ReaderHarmonyCapabilities | undefined;

export function readerHarmonyApi24(): boolean {
  return harmonyDistributionSupportsApi24(
    readHarmonyDistributionVersion((): number => deviceInfo.distributionOSApiVersion));
}

function nativeNavigationMaterial(api26: boolean): ReaderNativeNavigationMaterial {
  const supported = hdsMaterial.getSystemMaterialTypes();
  if (deviceInfo.distributionOSApiVersion >= 260000 && deviceInfo.apiAvailable('26.0.0')) {
    if (api26 && supported.includes(hdsMaterial.MaterialType.IMMERSIVE)) return 'immersive';
  }
  return supported.some(type => type !== hdsMaterial.MaterialType.NONE) ? 'adaptive' : 'unavailable';
}

function nativeMaterialLevel(): ReaderHarmonyMaterialLevel {
  if (deviceInfo.distributionOSApiVersion < 260000 || !deviceInfo.apiAvailable('26.0.0')) {
    return 'unknown';
  }
  const info = uiMaterial.getMaterialInfo();
  if (info?.state === uiMaterial.MaterialState.DISABLE) {
    return 'disabled';
  }
  const level = uiMaterial.getGlobalMaterialLevel();
  if (level === uiMaterial.MaterialLevel.EXQUISITE) return 'exquisite';
  if (level === uiMaterial.MaterialLevel.GENTLE) return 'gentle';
  if (level === uiMaterial.MaterialLevel.SMOOTH) return 'smooth';
  return 'unknown';
}

/** The optional HDS module and API 26 method are reached only through their
 * distribution and system-capability checks. These facts never enter backup. */
export function readerHarmonyCapabilities(): ReaderHarmonyCapabilities {
  if (capabilities === undefined) {
    capabilities = probeHarmonyCapabilities({
      distributionVersion: (): number => deviceInfo.distributionOSApiVersion,
      api26: (): boolean => {
        if (deviceInfo.distributionOSApiVersion >= 260000) return deviceInfo.apiAvailable('26.0.0');
        return false;
      },
      navigation: (): boolean => deviceInfo.deviceType !== 'tv' &&
        canIUse('SystemCapability.UIDesign.HDSComponent.Core'),
      material: nativeNavigationMaterial,
      grip: (): boolean => canIUse('SystemCapability.MultimodalAwareness.Motion'),
      surfaceMaterial: (): boolean => {
        if (deviceInfo.distributionOSApiVersion >= 260000 && deviceInfo.apiAvailable('26.0.0')) {
          return uiMaterial.isImmersiveMaterialSupported();
        }
        return false;
      },
      materialLevel: nativeMaterialLevel,
    });
  }
  return capabilities;
}
