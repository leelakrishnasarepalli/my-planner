import { BrowserWindow, Notification, app, ipcMain, shell, webContents } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  CategorizeStartResult,
  RefreshResult,
  SettingsInput,
  Ticket,
  TicketCategory,
  TicketDetails
} from "../shared/types.js";
import { categoryInstruction, defaultOpenAiModel, inferCategoryFromRules } from "../shared/categories.js";
import { applyCategoryCache, ticketsMissingCategoryCache } from "../shared/tickets.js";
import {
  createClickNextPageScript,
  createExtractionScript,
  createLoginScript,
  createTicketThreadExtractionScript
} from "./browserScripts.js";
import { loadCategoryCache, saveTicketCategory } from "./categoryCache.js";
import { getSettings, saveSettings } from "./settingsStore.js";

let mainWindow: BrowserWindow | null = null;
let sourceWebContentsId: number | null = null;
let enrichmentRunning = false;
let lastTickets: Ticket[] = [];
let browserOperationQueue: Promise<void> = Promise.resolve();

function getSourceWebContents() {
  if (!sourceWebContentsId) {
    throw new Error("Source browser is not ready yet.");
  }

  const contents = webContents.fromId(sourceWebContentsId);
  if (!contents) {
    throw new Error("Source browser was closed or detached.");
  }

  return contents;
}

function waitForLoad(contents: Electron.WebContents, timeoutMs = 20000) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    contents.once("did-finish-load", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function runBrowserOperation<T>(operation: () => Promise<T>): Promise<T> {
  const run = browserOperationQueue.then(operation, operation);
  browserOperationQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function mergeTickets(existing: Ticket[], incoming: Ticket[]) {
  const ticketsById = new Map(existing.map((ticket) => [ticket.ticket || ticket.subject, ticket]));

  for (const ticket of incoming) {
    ticketsById.set(ticket.ticket || ticket.subject, ticket);
  }

  return Array.from(ticketsById.values());
}

function mergeTicketUpdate(ticket: Ticket) {
  lastTickets = mergeTickets(lastTickets, [ticket]);
}

function parseCategory(value: unknown): TicketCategory {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "content publishing" || normalized === "projects" || normalized === "others") {
    return normalized;
  }

  return "others";
}

function parseCategorizationText(text: string): { category: TicketCategory; reason: string } {
  try {
    const parsed = JSON.parse(text) as { category?: unknown; reason?: unknown };
    return {
      category: parseCategory(parsed.category),
      reason: String(parsed.reason || "").trim() || "Categorized from ticket title and thread."
    };
  } catch {
    return {
      category: parseCategory(text),
      reason: "Categorized from ticket title and thread."
    };
  }
}

async function categorizeTicket(ticket: Ticket, threadText: string, openAiApiKey: string, openAiModel: string) {
  const fallbackCategory = inferCategoryFromRules(ticket, threadText);

  if (!openAiApiKey) {
    return {
      category: fallbackCategory,
      reason: "OpenAI API key is not configured; used local rule fallback.",
      status: "error" as const
    };
  }

  try {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey: openAiApiKey });
    const response = await client.responses.create({
      model: openAiModel || defaultOpenAiModel,
      input: [
        {
          role: "system",
          content: categoryInstruction
        },
        {
          role: "user",
          content: `Ticket: ${ticket.ticket}
Subject: ${ticket.subject}
From: ${ticket.from}
Status: ${ticket.status}
Thread:
${threadText.slice(0, 18000)}`
        }
      ],
      text: {
        format: {
          type: "json_schema",
          name: "ticket_category",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              category: {
                type: "string",
                enum: ["content publishing", "projects", "others"]
              },
              reason: {
                type: "string"
              }
            },
            required: ["category", "reason"]
          }
        }
      }
    });
    const outputText = response.output_text || "";
    return {
      ...parseCategorizationText(outputText),
      status: "done" as const
    };
  } catch (error) {
    return {
      category: fallbackCategory,
      reason: error instanceof Error ? `AI categorization failed; used local rule fallback. ${error.message}` : "AI categorization failed; used local rule fallback.",
      status: "error" as const
    };
  }
}

function ticketDetailUrl(ticket: Ticket, settings: SettingsInput) {
  if (ticket.ticketUrl) {
    return ticket.ticketUrl;
  }

  const base = settings.ticketsUrl || settings.loginUrl;
  if (!base || !ticket.ticket) {
    return "";
  }

  try {
    const url = new URL(base);
    url.searchParams.set("id", ticket.ticket);
    return url.toString();
  } catch {
    return "";
  }
}

async function loadTicketDetails(ticket: Ticket): Promise<TicketDetails> {
  const settings = await getSettings();
  const contents = getSourceWebContents();
  const detailUrl = ticketDetailUrl(ticket, settings);

  if (!detailUrl) {
    throw new Error("This ticket does not include a detail link.");
  }

  await contents.loadURL(detailUrl);
  await waitForLoad(contents);
  await delay(500);

  const result = (await contents.executeJavaScript(
    createTicketThreadExtractionScript(),
    true
  )) as Pick<TicketDetails, "threadText" | "threadMessages" | "internalAssignee1">;

  const threadText = result.threadText?.trim() || "";
  const threadMessages = result.threadMessages || [];
  const internalAssignee1 = result.internalAssignee1?.trim() || "";
  const updatedTicket: Ticket = {
    ...ticket,
    ticketUrl: detailUrl,
    threadText,
    threadMessages,
    internalAssignee1: internalAssignee1 || undefined
  };

  mergeTicketUpdate(updatedTicket);

  return {
    ticket: updatedTicket,
    threadText,
    threadMessages,
    internalAssignee1
  };
}

async function restoreTicketsPage() {
  const settings = await getSettings();
  const contents = getSourceWebContents();

  if (settings.ticketsUrl) {
    await contents.loadURL(settings.ticketsUrl);
    await waitForLoad(contents);
  }
}

async function enrichTickets(tickets: Ticket[]) {
  if (enrichmentRunning) {
    return;
  }

  enrichmentRunning = true;
  const settings = await getSettings();
  let categoryCache = await loadCategoryCache();
  let newlyCategorizedCount = 0;
  const uniqueTickets = ticketsMissingCategoryCache(applyCategoryCache(tickets, categoryCache), categoryCache);
  const total = uniqueTickets.length;

  if (!total) {
    enrichmentRunning = false;
    return;
  }

  try {
    for (const [index, ticket] of uniqueTickets.entries()) {
      const position = index + 1;
      let enrichedTicket: Ticket = {
        ...ticket,
        categoryStatus: "pending"
      };
      mainWindow?.webContents.send("ticket:enriched", {
        ticket: enrichedTicket,
        index: position,
        total,
        done: false,
        message: `Categorizing ${position} of ${total} new ticket${total === 1 ? "" : "s"}...`
      });

      try {
        const details = await loadTicketDetails(enrichedTicket);
        const category = await categorizeTicket(
          details.ticket,
          details.threadText,
          settings.openAiApiKey || "",
          settings.openAiModel || defaultOpenAiModel
        );
        enrichedTicket = {
          ...details.ticket,
          category: category.category,
          categoryReason: category.reason,
          categoryStatus: category.status
        };
        newlyCategorizedCount += 1;
        categoryCache = await saveTicketCategory(details.ticket.ticket, category.category, category.reason);
      } catch (error) {
        const fallbackCategory = inferCategoryFromRules(enrichedTicket, enrichedTicket.threadText || "");
        enrichedTicket = {
          ...enrichedTicket,
          category: fallbackCategory,
          categoryReason: error instanceof Error ? error.message : "Could not load ticket details.",
          categoryStatus: "error"
        };
        if (enrichedTicket.ticket) {
          categoryCache = await saveTicketCategory(
            enrichedTicket.ticket,
            fallbackCategory,
            enrichedTicket.categoryReason
          );
        }
      }

      mergeTicketUpdate(enrichedTicket);
      mainWindow?.webContents.send("ticket:enriched", {
        ticket: enrichedTicket,
        index: position,
        total,
        done: position === total,
        message:
          position === total
            ? `Finished categorizing ${total} new ticket${total === 1 ? "" : "s"}.`
            : `Categorizing ${position} of ${total} new ticket${total === 1 ? "" : "s"}...`
      });
    }

    if (newlyCategorizedCount > 0 && Notification.isSupported()) {
      new Notification({
        title: "Ticket categorization complete",
        body: `${newlyCategorizedCount} new ticket${newlyCategorizedCount === 1 ? "" : "s"} categorized.`
      }).show();
    }
  } finally {
    await restoreTicketsPage();
    enrichmentRunning = false;
  }
}

async function extractAllTicketPages(contents: Electron.WebContents): Promise<RefreshResult> {
  let allTickets: Ticket[] = [];
  let pageNumber = 1;
  const maxPages = 20;
  const categoryCache = await loadCategoryCache();

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const extractedPageTickets = (await contents.executeJavaScript(createExtractionScript(), true)) as Ticket[];
    const pageTickets = applyCategoryCache(extractedPageTickets, categoryCache);
    allTickets = mergeTickets(allTickets, pageTickets);
    if (allTickets.length > 0) {
      mainWindow?.webContents.send("source:tickets-page", {
        tickets: allTickets,
        pageNumber
      });
    }

    const clickResult = await contents.executeJavaScript(createClickNextPageScript(), true);
    if (!clickResult?.clicked) {
      break;
    }

    pageNumber += 1;
    await waitForLoad(contents, 4000);
    await delay(800);
  }

  return {
    tickets: applyCategoryCache(allTickets, categoryCache),
    extractedAt: new Date().toISOString(),
    pageCount: pageNumber
  };
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1100,
    minHeight: 720,
    title: "Ticket Dashboard",
    webPreferences: {
      preload: join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });

  if (!app.isPackaged) {
    await mainWindow.loadURL("http://127.0.0.1:5173");
  } else {
    const rendererUrl = pathToFileURL(join(__dirname, "../renderer/index.html")).toString();
    mainWindow.webContents.on("did-fail-load", (_event, _code, description) => {
      console.error(`Renderer failed to load: ${description}`);
    });
    await mainWindow.loadURL(rendererUrl);
  }
}

ipcMain.handle("settings:get", async () => getSettings());

ipcMain.handle("settings:save", async (_event, settings: SettingsInput) =>
  saveSettings(settings)
);

ipcMain.handle("source:register", async (_event, webContentsId: number) => {
  sourceWebContentsId = webContentsId;
  return true;
});

ipcMain.handle("source:login-and-open", async () => {
  return runBrowserOperation(async () => {
    const settings = await getSettings();
    const contents = getSourceWebContents();

    if (!settings.loginUrl || !settings.ticketsUrl || !settings.username || !settings.password) {
      throw new Error("Add login URL, tickets URL, username, and password in Settings first.");
    }

    await contents.loadURL(settings.loginUrl);
    await waitForLoad(contents);
    const loginResult = await contents.executeJavaScript(
      createLoginScript(settings.username, settings.password, settings.selectorOverrides),
      true
    );

    if (loginResult?.ok) {
      await waitForLoad(contents, 12000);
    }

    await contents.loadURL(settings.ticketsUrl);
    await waitForLoad(contents);

    const tickets = (await contents.executeJavaScript(createExtractionScript(), true)) as Ticket[];
    if (!loginResult?.ok && tickets.length === 0) {
      throw new Error(
        "Could not find username/password fields, and the tickets page was not reachable. If a manual login or verification step is visible, finish it in the source pane and then click Refresh."
      );
    }

    return true;
  });
});

ipcMain.handle("source:open-tickets", async () => {
  return runBrowserOperation(async () => {
    const settings = await getSettings();
    const contents = getSourceWebContents();

    if (!settings.ticketsUrl) {
      throw new Error("Add a tickets URL in Settings first.");
    }

    await contents.loadURL(settings.ticketsUrl);
    await waitForLoad(contents);
    return true;
  });
});

ipcMain.handle("source:refresh", async (): Promise<RefreshResult> => {
  return runBrowserOperation(async () => {
    const settings = await getSettings();
    const contents = getSourceWebContents();
    const result = await extractAllTicketPages(contents);
    if (result.tickets.length > 0) {
      lastTickets = result.tickets;
    }

    if (settings.ticketsUrl) {
      await contents.loadURL(settings.ticketsUrl);
      await waitForLoad(contents);
    }

    return result;
  });
});

ipcMain.handle("tickets:categorize", async (_event, tickets: Ticket[]): Promise<CategorizeStartResult> => {
  if (enrichmentRunning) {
    return {
      started: false,
      message: "Ticket categorization is already running.",
      total: tickets.length,
      cached: 0,
      uncached: 0
    };
  }

  const categoryCache = await loadCategoryCache();
  const uniqueTicketNumbers = Array.from(new Set(tickets.map((ticket) => ticket.ticket).filter(Boolean)));
  const cached = uniqueTicketNumbers.filter((ticket) => categoryCache[ticket]).length;
  const uncached = uniqueTicketNumbers.length - cached;

  if (uncached === 0) {
    return {
      started: false,
      message: `All ${uniqueTicketNumbers.length} ticket categories were loaded from saved cache.`,
      total: uniqueTicketNumbers.length,
      cached,
      uncached
    };
  }

  void runBrowserOperation(() => enrichTickets(tickets));
  const settings = await getSettings();
  const model = settings.openAiModel || defaultOpenAiModel;
  return {
    started: true,
    message:
      uncached === 0
        ? `All ${uniqueTicketNumbers.length} ticket categories were loaded from saved cache. Refreshing thread details...`
        : settings.openAiApiKey
          ? `Categorizing ${uncached} new ticket${uncached === 1 ? "" : "s"} with ${model}; ${cached} loaded from cache.`
          : `OpenAI API key is not configured; using local rule fallback for ${uncached} new ticket${uncached === 1 ? "" : "s"}; ${cached} loaded from cache.`,
    total: uniqueTicketNumbers.length,
    cached,
    uncached
  };
});

ipcMain.handle("ticket:get-details", async (_event, ticketNumber: string): Promise<TicketDetails> => {
  return runBrowserOperation(async () => {
    const ticket = lastTickets.find((candidate) => candidate.ticket === ticketNumber);
    if (!ticket) {
      throw new Error(`Ticket ${ticketNumber} is not loaded.`);
    }

    const details = await loadTicketDetails(ticket);
    await restoreTicketsPage();
    return details;
  });
});

ipcMain.handle("source:open-external", async () => {
  const settings = await getSettings();
  if (!settings.ticketsUrl) {
    throw new Error("Add a tickets URL in Settings first.");
  }
  await shell.openExternal(settings.ticketsUrl);
  return true;
});

ipcMain.handle("notify:refresh-complete", async (_event, message: string) => {
  if (Notification.isSupported()) {
    new Notification({
      title: "Ticket Dashboard refreshed",
      body: message
    }).show();
  }
  return true;
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
