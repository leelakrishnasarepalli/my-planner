import { contextBridge, ipcRenderer } from "electron";
import type {
  CategorizeStartResult,
  RefreshResult,
  SettingsInput,
  Ticket,
  TicketDetails,
  TicketEnrichment,
  TicketPageResult
} from "../shared/types.js";

const api = {
  getSettings: () => ipcRenderer.invoke("settings:get") as Promise<SettingsInput>,
  saveSettings: (settings: SettingsInput) =>
    ipcRenderer.invoke("settings:save", settings) as Promise<SettingsInput>,
  registerSource: (webContentsId: number) =>
    ipcRenderer.invoke("source:register", webContentsId) as Promise<boolean>,
  loginAndOpen: () => ipcRenderer.invoke("source:login-and-open") as Promise<boolean>,
  openTickets: () => ipcRenderer.invoke("source:open-tickets") as Promise<boolean>,
  openSourceExternal: () => ipcRenderer.invoke("source:open-external") as Promise<boolean>,
  refreshTickets: () => ipcRenderer.invoke("source:refresh") as Promise<RefreshResult>,
  categorizeTickets: (tickets: Ticket[]) =>
    ipcRenderer.invoke("tickets:categorize", tickets) as Promise<CategorizeStartResult>,
  getTicketDetails: (ticketNumber: string) =>
    ipcRenderer.invoke("ticket:get-details", ticketNumber) as Promise<TicketDetails>,
  notifyRefreshComplete: (message: string) =>
    ipcRenderer.invoke("notify:refresh-complete", message) as Promise<boolean>,
  onTicketsPage: (callback: (result: TicketPageResult) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: TicketPageResult) => callback(result);
    ipcRenderer.on("source:tickets-page", listener);
    return () => {
      ipcRenderer.removeListener("source:tickets-page", listener);
    };
  },
  onTicketEnriched: (callback: (result: TicketEnrichment) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: TicketEnrichment) => callback(result);
    ipcRenderer.on("ticket:enriched", listener);
    return () => {
      ipcRenderer.removeListener("ticket:enriched", listener);
    };
  }
};

contextBridge.exposeInMainWorld("ticketDashboard", api);

export type TicketDashboardApi = typeof api;
