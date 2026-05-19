import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CategoryFilter, PriorityColumn, SettingsInput, Ticket, TicketDetails } from "../../shared/types.js";
import { defaultOpenAiModel } from "../../shared/categories.js";
import {
  categoryFilters,
  filterTickets,
  priorityColumns,
  sortTicketsByDueDate,
  summarizeTicketChanges
} from "../../shared/tickets.js";
import "./styles/app.css";

const emptySettings: SettingsInput = {
  loginUrl: "",
  ticketsUrl: "",
  username: "",
  openAiModel: defaultOpenAiModel,
  password: "",
  openAiApiKey: "",
  selectorOverrides: {}
};

const autoRefreshMs = 10 * 60 * 1000;

const columnMeta: Record<PriorityColumn, { title: string; empty: string }> = {
  emergency: { title: "Emergency", empty: "No emergency tickets" },
  high: { title: "High", empty: "No high priority tickets" },
  normal: { title: "Normal", empty: "No normal priority tickets" },
  low: { title: "Low", empty: "No low priority tickets" }
};

const categoryLabels: Record<CategoryFilter, string> = {
  all: "All categories",
  "content publishing": "Content publishing",
  projects: "Projects",
  others: "Others"
};

type ProgressStep = "settings" | "login" | "tickets" | "extract" | "done" | "needsAction" | "error";

const progressSteps: Array<{ id: ProgressStep; label: string }> = [
  { id: "settings", label: "Settings" },
  { id: "login", label: "Login" },
  { id: "tickets", label: "Open tickets" },
  { id: "extract", label: "Pull data" },
  { id: "done", label: "Dashboard" }
];

function ProgressPanel({
  current,
  hasConfig,
  busy
}: {
  current: ProgressStep;
  hasConfig: boolean;
  busy: boolean;
}) {
  const activeIndex = progressSteps.findIndex((step) => step.id === current);
  const normalizedIndex = activeIndex >= 0 ? activeIndex : hasConfig ? 1 : 0;

  return (
    <div className="progressPanel" aria-label="Progress">
      {progressSteps.map((step, index) => {
        const isComplete = hasConfig && index < normalizedIndex;
        const isActive = step.id === current || (!hasConfig && step.id === "settings");
        return (
          <div
            className={`progressStep ${isComplete ? "complete" : ""} ${isActive ? "active" : ""}`}
            key={step.id}
          >
            <span>{isComplete ? "Done" : index + 1}</span>
            <strong>{step.label}</strong>
          </div>
        );
      })}
      {busy ? <div className="spinner" aria-label="Working" /> : null}
    </div>
  );
}

function SettingsDialog({
  initial,
  onClose,
  onSaved
}: {
  initial: SettingsInput;
  onClose: () => void;
  onSaved: (settings: SettingsInput) => void;
}) {
  const [form, setForm] = useState<SettingsInput>(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const update = (field: keyof SettingsInput, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const save = async () => {
    setError("");
    setSaving(true);
    try {
      const saved = await window.ticketDashboard.saveSettings({ ...form, selectorOverrides: {} });
      onSaved({ ...saved, password: form.password });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modalBackdrop" role="presentation">
      <section className="settingsDialog" role="dialog" aria-modal="true" aria-label="Settings">
        <header>
          <h2>Settings</h2>
          <button className="iconButton" onClick={onClose} aria-label="Close settings">
            x
          </button>
        </header>

        <label>
          Login URL
          <input value={form.loginUrl} onChange={(event) => update("loginUrl", event.target.value)} />
        </label>

        <label>
          Tickets URL
          <input value={form.ticketsUrl} onChange={(event) => update("ticketsUrl", event.target.value)} />
        </label>

        <div className="fieldRow">
          <label>
            Username
            <input value={form.username} onChange={(event) => update("username", event.target.value)} />
          </label>
          <label>
            Password
            <input
              type="password"
              value={form.password || ""}
              onChange={(event) => update("password", event.target.value)}
            />
          </label>
        </div>

        <label>
          OpenAI API key
          <input
            type="password"
            value={form.openAiApiKey || ""}
            onChange={(event) => update("openAiApiKey", event.target.value)}
            placeholder="Used for GPT-5 mini ticket categorization"
          />
        </label>

        <label>
          OpenAI model
          <input
            value={form.openAiModel || defaultOpenAiModel}
            onChange={(event) => update("openAiModel", event.target.value)}
          />
        </label>

        {error ? <p className="errorText">{error}</p> : null}

        <footer>
          <button className="secondaryButton" onClick={onClose}>
            Cancel
          </button>
          <button className="primaryButton" onClick={save} disabled={saving}>
            {saving ? "Saving..." : "Save"}
          </button>
        </footer>
      </section>
    </div>
  );
}

function TicketCard({ ticket, onOpen }: { ticket: Ticket; onOpen: (ticket: Ticket) => void }) {
  return (
    <article
      className={`ticketCard priority-${ticket.priority.toLowerCase().replace(/\s+/g, "-")}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(ticket)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(ticket);
        }
      }}
    >
      <div className="ticketCardTop">
        <strong>{ticket.ticket || "Ticket"}</strong>
        {ticket.category ? <span className="categoryBadge">{categoryLabels[ticket.category]}</span> : null}
      </div>
      <dl>
        <div>
          <dt>Due date</dt>
          <dd>{ticket.dueDate || "-"}</dd>
        </div>
        <div>
          <dt>Last updated</dt>
          <dd>{ticket.lastUpdated || "-"}</dd>
        </div>
        <div>
          <dt>From</dt>
          <dd className="fromValue">{ticket.from || "-"}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{ticket.status || "-"}</dd>
        </div>
        <div>
          <dt>Subject</dt>
          <dd>{ticket.subject}</dd>
        </div>
      </dl>
    </article>
  );
}

function KanbanBoard({ tickets, onOpenTicket }: { tickets: Ticket[]; onOpenTicket: (ticket: Ticket) => void }) {
  const grouped = useMemo(
    () =>
      tickets.reduce<Record<PriorityColumn, Ticket[]>>(
        (columns, ticket) => {
          columns[ticket.column].push(ticket);
          return columns;
        },
        { emergency: [], high: [], normal: [], low: [] }
      ),
    [tickets]
  );

  return (
    <main className="kanbanBoard">
      {priorityColumns.map((column) => (
        <section className="kanbanColumn" key={column}>
          <header>
            <h2>{columnMeta[column].title}</h2>
            <span>{grouped[column].length}</span>
          </header>
          <div className="ticketList">
            {grouped[column].length ? (
              sortTicketsByDueDate(grouped[column]).map((ticket, index) => (
                <TicketCard ticket={ticket} key={`${ticket.ticket}-${index}`} onOpen={onOpenTicket} />
              ))
            ) : (
              <p className="emptyState">{columnMeta[column].empty}</p>
            )}
          </div>
        </section>
      ))}
    </main>
  );
}

function TicketDetailsModal({
  details,
  loading,
  error,
  onClose
}: {
  details: TicketDetails | null;
  loading: boolean;
  error: string;
  onClose: () => void;
}) {
  const ticket = details?.ticket;

  return (
    <div className="modalBackdrop" role="presentation">
      <section className="ticketDetailsDialog" role="dialog" aria-modal="true" aria-label="Ticket details">
        <header>
          <div>
            <h2>{ticket?.ticket || "Ticket details"}</h2>
            <p>{ticket?.subject || "Loading ticket thread..."}</p>
          </div>
          <button className="iconButton" onClick={onClose} aria-label="Close ticket details">
            x
          </button>
        </header>

        {loading ? <div className="actionBanner modalBanner">Loading ticket thread...</div> : null}
        {error ? <div className="errorBanner modalBanner">{error}</div> : null}

        {ticket ? (
          <dl className="ticketDetailsMeta">
            <div className="highlightMeta">
              <dt>Internal Assignee 1</dt>
              <dd>{ticket.internalAssignee1 || details?.internalAssignee1 || "-"}</dd>
            </div>
            <div>
              <dt>Due date</dt>
              <dd>{ticket.dueDate || "-"}</dd>
            </div>
            <div>
              <dt>Last updated</dt>
              <dd>{ticket.lastUpdated || "-"}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{ticket.status || "-"}</dd>
            </div>
            <div>
              <dt>From</dt>
              <dd>{ticket.from || "-"}</dd>
            </div>
            <div>
              <dt>Category</dt>
              <dd>{ticket.category ? categoryLabels[ticket.category] : "Not categorized yet"}</dd>
            </div>
            <div>
              <dt>Category reason</dt>
              <dd>{ticket.categoryReason || "-"}</dd>
            </div>
          </dl>
        ) : null}

        <section className="threadPanel">
          <h3>Ticket thread</h3>
          {details?.threadMessages.length ? (
            details.threadMessages.map((message, index) => (
              <article className="threadMessage" key={`${message.timestamp || index}-${index}`}>
                <header>
                  <strong>{message.author || "Message"}</strong>
                  {message.timestamp ? <span>{message.timestamp}</span> : null}
                </header>
                <p>{message.body}</p>
              </article>
            ))
          ) : details?.threadText ? (
            <pre>{details.threadText}</pre>
          ) : !loading ? (
            <p className="emptyState">No thread text was found for this ticket.</p>
          ) : null}
        </section>
      </section>
    </div>
  );
}

function App() {
  const webviewRef = useRef<HTMLElement | null>(null);
  const autoRefreshRef = useRef<number | null>(null);
  const autoLoginStartedRef = useRef(false);
  const operationInProgressRef = useRef(false);
  const previousTicketsRef = useRef<Ticket[]>([]);
  const hasRefreshBaselineRef = useRef(false);
  const [settings, setSettings] = useState<SettingsInput>(emptySettings);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [status, setStatus] = useState("Step 1: open Settings and enter the login URL, tickets URL, username, and password.");
  const [error, setError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sourceReady, setSourceReady] = useState(false);
  const [lastRefresh, setLastRefresh] = useState("");
  const [progressStep, setProgressStep] = useState<ProgressStep>("settings");
  const [pageStatus, setPageStatus] = useState("");
  const [refreshNotice, setRefreshNotice] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [ticketSearch, setTicketSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [categorizationStatus, setCategorizationStatus] = useState("");
  const [selectedTicketNumber, setSelectedTicketNumber] = useState("");
  const [ticketDetails, setTicketDetails] = useState<TicketDetails | null>(null);
  const [ticketDetailsLoading, setTicketDetailsLoading] = useState(false);
  const [ticketDetailsError, setTicketDetailsError] = useState("");

  const hasConfig = Boolean(
    settings.loginUrl && settings.ticketsUrl && settings.username && settings.password
  );

  useEffect(() => {
    void window.ticketDashboard.getSettings().then((loaded) => {
      setSettings(loaded);
      if (!loaded.loginUrl || !loaded.ticketsUrl || !loaded.username || !loaded.password) {
        setSettingsOpen(true);
      } else {
        setProgressStep("login");
        setStatus("Ready. Login & Sync will start automatically.");
      }
    });
  }, []);

  useEffect(() => {
    const webview = webviewRef.current as (HTMLElement & { getWebContentsId?: () => number }) | null;
    if (!webview) {
      return;
    }

    const register = () => {
      if (webview.getWebContentsId) {
        void window.ticketDashboard.registerSource(webview.getWebContentsId());
        setSourceReady(true);
      }
    };

    webview.addEventListener("did-attach", register);
    webview.addEventListener("dom-ready", register);

    return () => {
      webview.removeEventListener("did-attach", register);
      webview.removeEventListener("dom-ready", register);
    };
  }, []);

  useEffect(() => {
    return window.ticketDashboard.onTicketsPage((result) => {
      setTickets(result.tickets);
      setPageStatus(`Pulled page ${result.pageNumber}; ${result.tickets.length} total ticket${result.tickets.length === 1 ? "" : "s"} so far.`);
      setStatus(`Pulled page ${result.pageNumber}; cards are appearing as data arrives.`);
    });
  }, []);

  useEffect(() => {
    return window.ticketDashboard.onTicketEnriched((result) => {
      setTickets((current) =>
        current.map((ticket) => (ticket.ticket === result.ticket.ticket ? { ...ticket, ...result.ticket } : ticket))
      );
      setCategorizationStatus(result.message);
      if (result.done) {
        startAutoRefresh();
      }
      if (selectedTicketNumber && result.ticket.ticket === selectedTicketNumber) {
        setTicketDetails((current) =>
          current
            ? {
                ticket: { ...current.ticket, ...result.ticket },
                threadText: result.ticket.threadText || current.threadText,
                threadMessages: result.ticket.threadMessages || current.threadMessages
              }
            : current
        );
      }
    });
  }, [selectedTicketNumber]);

  useEffect(() => {
    return () => {
      if (autoRefreshRef.current) {
        window.clearInterval(autoRefreshRef.current);
      }
    };
  }, []);

  const run = async (message: string, action: () => Promise<void>) => {
    if (operationInProgressRef.current) {
      return;
    }

    operationInProgressRef.current = true;
    setBusy(true);
    setError("");
    setStatus(message);
    try {
      await action();
    } catch (err) {
      setProgressStep("error");
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      operationInProgressRef.current = false;
      setBusy(false);
    }
  };

  const stopAutoRefresh = () => {
    if (autoRefreshRef.current) {
      window.clearInterval(autoRefreshRef.current);
      autoRefreshRef.current = null;
    }
  };

  const finishRefresh = async (resultTickets: Ticket[], pageCount: number | undefined, mode: "manual" | "auto") => {
    const timestamp = new Date().toLocaleString();
    const resultCount = resultTickets.length;
    const notice =
      `${mode === "auto" ? "Auto refresh" : "Refresh"} completed at ${timestamp}: ` +
      `${resultCount} ticket${resultCount === 1 ? "" : "s"} across ${pageCount || 1} page${pageCount === 1 ? "" : "s"}.`;
    setRefreshNotice(notice);

    const changes = summarizeTicketChanges(previousTicketsRef.current, resultTickets);
    if (mode === "auto" && hasRefreshBaselineRef.current && changes.hasChanges) {
      await window.ticketDashboard.notifyRefreshComplete(changes.message);
    }

    previousTicketsRef.current = resultTickets;
    hasRefreshBaselineRef.current = true;
  };

  const extractTickets = async (emptyMessage: string, mode: "manual" | "auto" = "manual") => {
    setProgressStep("extract");
    setStatus(`${mode === "auto" ? "Auto refresh:" : "Pulling"} ticket rows from the visible tickets table...`);
    setPageStatus("Starting ticket pull...");
    const result = await window.ticketDashboard.refreshTickets();

    if (result.tickets.length === 0) {
      const failedAt = new Date().toLocaleString();
      setProgressStep("needsAction");
      setStatus("Waiting for the tickets table.");
      setPageStatus(lastRefresh ? `Last successful refresh ${lastRefresh}` : "No successful ticket pull yet.");
      setRefreshNotice(
        mode === "auto"
          ? `Auto refresh failed at ${failedAt}. Existing cards were kept on screen.`
          : `Refresh failed at ${failedAt}. Existing cards were kept on screen.`
      );
      setError(
        mode === "auto"
          ? `${emptyMessage} The app will try again automatically. Existing cards were kept on screen.`
          : emptyMessage
      );
      return;
    }

    setError("");
    setLastRefresh(new Date(result.extractedAt).toLocaleString());
    setTickets(result.tickets);
    setProgressStep("done");
    setPageStatus(`Finished ${result.pageCount || 1} page${result.pageCount === 1 ? "" : "s"}.`);
    setStatus(`Done. Loaded ${result.tickets.length} ticket${result.tickets.length === 1 ? "" : "s"} by priority.`);
    await finishRefresh(result.tickets, result.pageCount, mode);
    stopAutoRefresh();
    const categorizeResult = await window.ticketDashboard.categorizeTickets(result.tickets);
    setCategorizationStatus(categorizeResult.message);
    if (!categorizeResult.started) {
      startAutoRefresh();
    }
  };

  const runAutoRefresh = async () => {
    if (operationInProgressRef.current) {
      return;
    }

    await run("Auto refresh running...", async () => {
      setProgressStep("tickets");
      await window.ticketDashboard.loginAndOpen();
      await extractTickets(
        "Auto refresh could not find the tickets table after trying the saved login.",
        "auto"
      );
    });
  };

  const startAutoRefresh = () => {
    stopAutoRefresh();

    autoRefreshRef.current = window.setInterval(() => {
      void runAutoRefresh();
    }, autoRefreshMs);
  };

  const loginAndOpen = () =>
    run("Starting login and ticket sync...", async () => {
      if (!hasConfig) {
        setProgressStep("settings");
        setSettingsOpen(true);
        throw new Error("Settings are incomplete. Add login URL, tickets URL, username, and password first.");
      }
      setProgressStep("login");
      setStatus("Logging in with the saved credentials...");
      await window.ticketDashboard.loginAndOpen();
      setProgressStep("tickets");
      setStatus("Tickets page loaded. Pulling data now...");
      await extractTickets(
        "Login finished, but no ticket table was found yet. If the source pane is asking for MFA or another manual step, finish it there, then click Refresh."
      );
    });

  useEffect(() => {
    if (!hasConfig || !sourceReady || autoLoginStartedRef.current) {
      return;
    }

    autoLoginStartedRef.current = true;
    setStatus("Starting Login & Sync automatically...");
    loginAndOpen();
  }, [hasConfig, sourceReady]);

  const openTickets = () =>
    run("Opening tickets page...", async () => {
      if (!settings.ticketsUrl) {
        setProgressStep("settings");
        setSettingsOpen(true);
        throw new Error("Add the tickets URL in Settings first.");
      }
      setProgressStep("tickets");
      await window.ticketDashboard.openTickets();
      await extractTickets(
        "The tickets URL opened, but no ticket table was found yet. Make sure the source pane shows the ticket list, then click Refresh."
      );
    });

  const refreshTickets = () =>
    run("Extracting visible ticket rows...", async () => {
      await extractTickets(
        "No ticket table was found in the source pane. If you are still on login or verification, finish that first; otherwise open the Tickets page and try Refresh again."
      );
    });

  const openSourceExternal = () =>
    run("Opening source page in your browser...", async () => {
      await window.ticketDashboard.openSourceExternal();
      setStatus("Opened the source tickets page in your default browser.");
    });

  const visibleTickets = useMemo(
    () => filterTickets(tickets, ticketSearch, categoryFilter),
    [tickets, ticketSearch, categoryFilter]
  );

  const applySearch = () => {
    setTicketSearch(searchInput);
  };

  const clearSearch = () => {
    setSearchInput("");
    setTicketSearch("");
  };

  const openTicketDetails = async (ticket: Ticket) => {
    setSelectedTicketNumber(ticket.ticket);
    setTicketDetails({
      ticket,
      threadText: ticket.threadText || "",
      threadMessages: ticket.threadMessages || []
    });
    setTicketDetailsError("");

    setTicketDetailsLoading(true);
    try {
      const details = await window.ticketDashboard.getTicketDetails(ticket.ticket);
      setTicketDetails(details);
      setTickets((current) =>
        current.map((candidate) =>
          candidate.ticket === details.ticket.ticket ? { ...candidate, ...details.ticket } : candidate
        )
      );
    } catch (err) {
      setTicketDetailsError(err instanceof Error ? err.message : "Could not load ticket details.");
    } finally {
      setTicketDetailsLoading(false);
    }
  };

  const closeTicketDetails = () => {
    setSelectedTicketNumber("");
    setTicketDetails(null);
    setTicketDetailsError("");
    setTicketDetailsLoading(false);
  };

  return (
    <div className="appShell">
      <header className="topBar">
        <div>
          <h1>Ticket Dashboard</h1>
          <p>{status}</p>
        </div>
        <nav>
          <button className="secondaryButton" onClick={() => setSettingsOpen(true)}>
            Settings
          </button>
          <button className="secondaryButton" onClick={openTickets} disabled={busy}>
            Open Tickets
          </button>
          <button className="primaryButton" onClick={loginAndOpen} disabled={busy}>
            Login & Sync
          </button>
          <button className="primaryButton" onClick={refreshTickets} disabled={busy}>
            Refresh
          </button>
        </nav>
      </header>

      <ProgressPanel current={progressStep} hasConfig={hasConfig} busy={busy} />

      {error ? <div className="errorBanner">{error}</div> : null}
      {refreshNotice ? <div className="refreshBanner">{refreshNotice}</div> : null}
      {!hasConfig ? (
        <div className="actionBanner">
          Start here: click <strong>Settings</strong>, then enter the login URL, tickets URL, username, and password.
        </div>
      ) : progressStep === "login" ? (
        <div className="actionBanner">
          Login & Sync starts automatically when the app opens. If manual verification appears, finish it in the source pane.
        </div>
      ) : null}

      <section className="workspace">
        <div className="dashboardPane">
          <div className="paneHeader">
            <div>
              <strong>Tickets</strong>
              <span>
                {pageStatus || (lastRefresh ? `Last refresh ${lastRefresh}` : "No tickets loaded yet")}
              </span>
            </div>
            <div className="searchControls">
              <input
                aria-label="Search by ticket number"
                placeholder="Ticket #"
                value={searchInput}
                onChange={(event) => {
                  setSearchInput(event.target.value);
                  if (!event.target.value) {
                    setTicketSearch("");
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    applySearch();
                  }
                }}
              />
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value as CategoryFilter)}
              >
                {categoryFilters.map((category) => (
                  <option key={category} value={category}>
                    {categoryLabels[category]}
                  </option>
                ))}
              </select>
              <button className="secondaryButton" onClick={applySearch}>
                Search
              </button>
              {ticketSearch ? (
                <button className="secondaryButton" onClick={clearSearch}>
                  Clear
                </button>
              ) : null}
            </div>
            <button className="secondaryButton" onClick={openSourceExternal} disabled={busy}>
              Open Source in Browser
            </button>
          </div>
          {categorizationStatus ? <div className="categoryStatus">{categorizationStatus}</div> : null}
          <KanbanBoard tickets={visibleTickets} onOpenTicket={openTicketDetails} />
        </div>

        <webview
          ref={webviewRef}
          className="hiddenSourceWebview"
          src={settings.loginUrl || "about:blank"}
          partition="persist:ticket-dashboard"
          allowpopups={true}
        />
      </section>

      {settingsOpen ? (
        <SettingsDialog
          initial={settings}
          onClose={() => setSettingsOpen(false)}
          onSaved={(saved) => {
            setSettings(saved);
            setProgressStep("login");
            setStatus("Settings saved. Click Login & Sync once; no extra click is needed unless verification appears.");
          }}
        />
      ) : null}

      {selectedTicketNumber ? (
        <TicketDetailsModal
          details={ticketDetails}
          loading={ticketDetailsLoading}
          error={ticketDetailsError}
          onClose={closeTicketDetails}
        />
      ) : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
