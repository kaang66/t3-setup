import { contextBridge, ipcRenderer } from "electron";

const CHANNEL = "ghost:voice-panel";

contextBridge.exposeInMainWorld("ghostVoice", {
  send: (message: unknown) => ipcRenderer.send(CHANNEL, message),
  onMessage: (listener: (message: unknown) => void) => {
    ipcRenderer.on(CHANNEL, (_event, message: unknown) => listener(message));
  },
});
