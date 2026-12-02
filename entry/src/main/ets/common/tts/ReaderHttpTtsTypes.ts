export type ReaderHttpTtsConfig = {
  id: number;
  name: string;
  url: string;
  readerProfile?: string;
  contentType?: string;
  concurrentRate?: string;
  loginUrl?: string;
  loginUi?: string;
  header?: string;
  jsLib?: string;
  enabledCookieJar?: boolean;
  loginCheckJs?: string;
  lastUpdateTime: number;
};
