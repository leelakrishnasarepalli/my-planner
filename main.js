"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const node_path_1 = require("node:path");
const browserScripts_js_1 = require("./browserScripts.js");
const settingsStore_js_1 = require("./settingsStore.js");
let mainWindow = null;
let sourceWebContentsId = null;
function getSourceWebContents() {
    if (!sourceWebContentsId) {
        throw new Error("Source browser is not ready yet.");
    }
    const contents = electron_1.webContents.fromId(sourceWebContentsId);
    if (!contents) {
        throw new Error("Source browser was closed or detached.");
    }
    return contents;
}
function waitForLoad(contents, timeoutMs = 20000) {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        contents.once("did-finish-load", () => {
            clearTimeout(timer);
            resolve();
        });
    });
}
async function createWindow() {
    mainWindow = new electron_1.BrowserWindow({
        width: 1440,
        height: 940,
        minWidth: 1100,
        minHeight: 720,
        title: "Ticket Dashboard",
        webPreferences: {
            preload: (0, node_path_1.join)(__dirname, "../preload/preload.js"),
            contextIsolation: true,
            nodeIntegration: false,
            webviewTag: true
        }
    });
    if (!electron_1.app.isPackaged) {
        await mainWindow.loadURL("http://127.0.0.1:5173");
    }
    else {
        await mainWindow.loadFile((0, node_path_1.join)(__dirname, "../renderer/index.html"));
    }
}
electron_1.ipcMain.handle("settings:get", async () => (0, settingsStore_js_1.getSettings)());
electron_1.ipcMain.handle("settings:save", async (_event, settings) => (0, settingsStore_js_1.saveSettings)(settings));
electron_1.ipcMain.handle("source:register", async (_event, webContentsId) => {
    sourceWebContentsId = webContentsId;
    return true;
});
electron_1.ipcMain.handle("source:login-and-open", async () => {
    const settings = await (0, settingsStore_js_1.getSettings)();
    const contents = getSourceWebContents();
    if (!settings.loginUrl || !settings.ticketsUrl || !settings.username || !settings.password) {
        throw new Error("Add login URL, tickets URL, username, and password in Settings first.");
    }
    await contents.loadURL(settings.loginUrl);
    await waitForLoad(contents);
    const loginResult = await contents.executeJavaScript((0, browserScripts_js_1.createLoginScript)(settings.username, settings.password, settings.selectorOverrides), true);
    if (!loginResult?.ok) {
        throw new Error(loginResult?.reason || "Login automation could not submit the form.");
    }
    await waitForLoad(contents, 12000);
    await contents.loadURL(settings.ticketsUrl);
    await waitForLoad(contents);
    return true;
});
electron_1.ipcMain.handle("source:open-tickets", async () => {
    const settings = await (0, settingsStore_js_1.getSettings)();
    const contents = getSourceWebContents();
    if (!settings.ticketsUrl) {
        throw new Error("Add a tickets URL in Settings first.");
    }
    await contents.loadURL(settings.ticketsUrl);
    await waitForLoad(contents);
    return true;
});
electron_1.ipcMain.handle("source:refresh", async () => {
    const contents = getSourceWebContents();
    const tickets = await contents.executeJavaScript((0, browserScripts_js_1.createExtractionScript)(), true);
    return {
        tickets,
        extractedAt: new Date().toISOString()
    };
});
electron_1.app.whenReady().then(createWindow);
electron_1.app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        electron_1.app.quit();
    }
});
electron_1.app.on("activate", () => {
    if (electron_1.BrowserWindow.getAllWindows().length === 0) {
        void createWindow();
    }
});
