import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const hash = cryptoFramework.createMd('SHA256');
  await hash.update({ data: bytes });
  const alphabet = '0123456789abcdef';
  let output = '';
  for (const byte of (await hash.digest()).data) output += alphabet[byte >> 4] + alphabet[byte & 15];
  return output;
}
export function sha256Text(text: string): Promise<string> { return sha256Bytes(new util.TextEncoder().encodeInto(text)); }
