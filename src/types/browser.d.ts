/**
 * Minimal WebExtension `browser.*` TypeScript declarations for offline builds.
 */
declare namespace browser {
  namespace runtime {
    interface MessageSender {
      tab?: tabs.Tab;
      frameId?: number;
      id?: string;
      url?: string;
    }
    interface InstalledDetails {
      reason: 'install' | 'update' | 'browser_update';
      previousVersion?: string;
    }
    function getURL(path: string): string;
    function getManifest(): { version: string; name: string; [key: string]: any };
    function sendMessage(message: any): Promise<any>;
    function openOptionsPage(): Promise<void>;
    const onMessage: {
      addListener(
        cb: (message: any, sender: MessageSender) => Promise<any> | any | void
      ): void;
    };
    const onInstalled: {
      addListener(cb: (details: InstalledDetails) => void): void;
    };
    const onStartup: {
      addListener(cb: () => void): void;
    };
  }

  namespace storage {
    interface StorageArea {
      get(keys?: string | string[] | Record<string, any> | null): Promise<Record<string, any>>;
      set(items: Record<string, any>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    interface StorageChange {
      oldValue?: any;
      newValue?: any;
    }
    const local: StorageArea;
    const session: StorageArea | undefined;
    const onChanged: {
      addListener(cb: (changes: Record<string, StorageChange>, areaName: string) => void): void;
    };
  }

  namespace tabs {
    interface Tab {
      id?: number;
      url?: string;
      active?: boolean;
      windowId?: number;
    }
    function get(tabId: number): Promise<Tab>;
    function query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function sendMessage(tabId: number, message: any, options?: { frameId?: number }): Promise<any>;
    function reload(tabId: number): Promise<void>;
    const onRemoved: {
      addListener(cb: (tabId: number) => void): void;
    };
  }

  namespace webNavigation {
    interface CommittedDetails {
      tabId: number;
      url: string;
      frameId: number;
    }
    const onCommitted: {
      addListener(cb: (details: CommittedDetails) => void): void;
    };
  }

  namespace webRequest {
    interface HttpHeader {
      name: string;
      value?: string;
      binaryValue?: number[];
    }
    interface RequestFilter {
      urls: string[];
      types?: string[];
    }
    interface BeforeSendHeadersDetails {
      requestId: string;
      url: string;
      tabId: number;
      frameId: number;
      type: string;
      originUrl?: string;
      documentUrl?: string;
      requestHeaders?: HttpHeader[];
    }
    interface BlockingResponse {
      cancel?: boolean;
      requestHeaders?: HttpHeader[];
    }
    const onBeforeSendHeaders: {
      addListener(
        cb: (details: BeforeSendHeadersDetails) => BlockingResponse | void,
        filter: RequestFilter,
        extraInfoSpec?: string[]
      ): void;
    };
  }

  namespace privacy {
    interface Setting<T = any> {
      get(details: Record<string, any>): Promise<{ value: T }>;
      set(details: { value: T }): Promise<void>;
    }
    const network: {
      webRTCIPHandlingPolicy: Setting<string>;
    };
    const websites: {
      resistFingerprinting: Setting<boolean>;
    };
  }

  namespace action {
    function setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
    function setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
    function setTitle(details: { title: string; tabId?: number }): Promise<void>;
  }

  namespace browserAction {
    function setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
    function setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
    function setTitle(details: { title: string; tabId?: number }): Promise<void>;
  }

  namespace notifications {
    function create(
      id: string,
      options: { type: string; title: string; message: string; iconUrl?: string }
    ): Promise<string>;
  }
}
