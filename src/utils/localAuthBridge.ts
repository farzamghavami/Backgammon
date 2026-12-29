import { PluginListenerHandle, registerPlugin } from '@capacitor/core';

export interface LocalAuthBridgePlugin {
  hasNativeGoogleConfig(): Promise<{ configured: boolean }>;
  startServer(): Promise<{ url: string; port: number }>;
  openSystemBrowser(options: { url: string }): Promise<void>;
  stopServer(): Promise<void>;
  addListener(
    eventName: 'authCodeReceived',
    listenerFunc: (data: { code: string }) => void
  ): Promise<PluginListenerHandle>;
}

export const LocalAuthBridge = registerPlugin<LocalAuthBridgePlugin>('LocalAuthBridge');
