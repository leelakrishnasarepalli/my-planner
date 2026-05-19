import type {
  CategoryFilter,
  PriorityColumn,
  Ticket,
  TicketCategory,
  TicketCategoryCacheEntry,
  TicketChangeSummary
} from "./types.js";

export const priorityColumns: PriorityColumn[] = ["emergency", "high", "normal", "low"];
export const categoryFilters: CategoryFilter[] = ["all", "content publishing", "projects", "others"];

type TicketRowField =
  | "ticket"
  | "lastUpdated"
  | "subject"
  | "from"
  | "priority"
  | "assignedTo"
  | "status"
  | "dueDate";

const headerAliases: Record<TicketRowField, string[]> = {
  ticket: ["ticket", "id", "number"],
  lastUpdated: ["last updated", "updated", "modified"],
  subject: ["subject", "title", "summary"],
  from: ["from", "requester", "opened by", "created by"],
  priority: ["priority", "severity"],
  assignedTo: ["assigned to", "assignee", "owner"],
  status: ["status", "state"],
  dueDate: ["due date", "due", "deadline"]
};

const normalizeHeader = (value: string) =>
  value.replace(/\s+/g, " ").trim().toLowerCase();

export function mapPriorityToColumn(priority: string): PriorityColumn {
  const normalized = priority.trim().toLowerCase();

  if (normalized.includes("emergency")) {
    return "emergency";
  }

  if (normalized.includes("high")) {
    return "high";
  }

  if (normalized.includes("low")) {
    return "low";
  }

  return "normal";
}

export function dueDateSortValue(dueDate: string): number {
  const normalized = dueDate.trim().toLowerCase();

  if (!normalized || normalized === "-") {
    return Number.POSITIVE_INFINITY;
  }

  if (normalized === "yesterday") {
    return -1;
  }

  if (normalized === "today" || normalized === "now") {
    return 0;
  }

  if (normalized === "tomorrow") {
    return 1;
  }

  const numberMatch = normalized.match(/(\d+)/);
  const amount = numberMatch ? Number(numberMatch[1]) : 1;
  const unitMultiplier = normalized.includes("month")
    ? 30
    : normalized.includes("week")
      ? 7
      : 1;
  const value = amount * unitMultiplier;

  if (normalized.includes("ago") || normalized.includes("overdue")) {
    return -value;
  }

  if (normalized.startsWith("in ") || normalized.includes("from now")) {
    return value;
  }

  return value;
}

function dueDateSortParts(dueDate: string): [number, number] {
  const normalized = dueDate.trim().toLowerCase();

  if (!normalized || normalized === "-") {
    return [3, Number.POSITIVE_INFINITY];
  }

  const value = Math.abs(dueDateSortValue(dueDate));

  if (normalized.startsWith("in ") || normalized.includes("from now")) {
    return [0, value];
  }

  if (normalized.includes("month")) {
    return [2, value];
  }

  if (normalized.includes("ago") || normalized === "yesterday" || normalized.includes("overdue")) {
    return [1, value];
  }

  return [0, value];
}

export function sortTicketsByDueDate(tickets: Ticket[]): Ticket[] {
  return [...tickets].sort((left, right) => {
    const [leftBucket, leftValue] = dueDateSortParts(left.dueDate);
    const [rightBucket, rightValue] = dueDateSortParts(right.dueDate);
    const bucketDiff = leftBucket - rightBucket;

    if (bucketDiff !== 0) {
      return bucketDiff;
    }

    const valueDiff = leftValue - rightValue;
    if (valueDiff !== 0) {
      return valueDiff;
    }

    return left.ticket.localeCompare(right.ticket, undefined, { numeric: true });
  });
}

export function normalizeTicketCategory(value: string): TicketCategory {
  const normalized = value.trim().toLowerCase();
  if (normalized === "content publishing" || normalized === "projects" || normalized === "others") {
    return normalized;
  }

  return "others";
}

export function filterTicketsByNumber(tickets: Ticket[], query: string): Ticket[] {
  const normalized = query.trim();

  if (!normalized) {
    return tickets;
  }

  return tickets.filter((ticket) => ticket.ticket.includes(normalized));
}

export function filterTicketsByCategory(tickets: Ticket[], category: CategoryFilter): Ticket[] {
  if (category === "all") {
    return tickets;
  }

  return tickets.filter((ticket) => ticket.category === category);
}

export function filterTickets(tickets: Ticket[], query: string, category: CategoryFilter): Ticket[] {
  return filterTicketsByCategory(filterTicketsByNumber(tickets, query), category);
}

export function applyCategoryCache(
  tickets: Ticket[],
  cache: Record<string, TicketCategoryCacheEntry>
): Ticket[] {
  return tickets.map((ticket) => {
    const cached = cache[ticket.ticket];
    if (!cached) {
      return ticket;
    }

    return {
      ...ticket,
      category: cached.category,
      categoryReason: cached.reason,
      categoryStatus: "done"
    };
  });
}

export function ticketsMissingCategoryCache(
  tickets: Ticket[],
  cache: Record<string, TicketCategoryCacheEntry>
): Ticket[] {
  return Array.from(
    new Map(tickets.filter((ticket) => ticket.ticket && !cache[ticket.ticket]).map((ticket) => [ticket.ticket, ticket])).values()
  );
}

export function summarizeTicketChanges(previous: Ticket[], next: Ticket[]): TicketChangeSummary {
  const previousByTicket = new Map(previous.filter((ticket) => ticket.ticket).map((ticket) => [ticket.ticket, ticket]));
  const nextByTicket = new Map(next.filter((ticket) => ticket.ticket).map((ticket) => [ticket.ticket, ticket]));
  const added = Array.from(nextByTicket.keys()).filter((ticket) => !previousByTicket.has(ticket)).sort();
  const removed = Array.from(previousByTicket.keys()).filter((ticket) => !nextByTicket.has(ticket)).sort();
  const statusChanged = Array.from(nextByTicket.values())
    .filter((ticket) => {
      const previousTicket = previousByTicket.get(ticket.ticket);
      return previousTicket && previousTicket.status !== ticket.status;
    })
    .map((ticket) => ({
      ticket: ticket.ticket,
      from: previousByTicket.get(ticket.ticket)?.status || "",
      to: ticket.status
    }))
    .sort((left, right) => left.ticket.localeCompare(right.ticket, undefined, { numeric: true }));

  const parts = [
    added.length ? `${added.length} new ticket${added.length === 1 ? "" : "s"}` : "",
    removed.length ? `${removed.length} removed ticket${removed.length === 1 ? "" : "s"}` : "",
    ...statusChanged.slice(0, 3).map((change) => `Ticket ${change.ticket} changed ${change.from} -> ${change.to}`)
  ].filter(Boolean);

  const extraStatusChanges = statusChanged.length > 3 ? `, plus ${statusChanged.length - 3} more status change${statusChanged.length - 3 === 1 ? "" : "s"}` : "";
  const message = parts.length ? `${parts.join("; ")}${extraStatusChanges}` : "";

  return {
    hasChanges: added.length > 0 || removed.length > 0 || statusChanged.length > 0,
    added,
    removed,
    statusChanged,
    message
  };
}

export function normalizeTicket(row: Partial<Omit<Ticket, "column">>): Ticket {
  const status = row.status?.trim() || "Open";
  const priority = row.priority?.trim() || "Normal";

  return {
    ticket: row.ticket?.trim() || "",
    lastUpdated: row.lastUpdated?.trim() || "",
    subject: row.subject?.trim() || "(No subject)",
    from: row.from?.trim() || "",
    priority,
    assignedTo: row.assignedTo?.trim() || "",
    status,
    dueDate: row.dueDate?.trim() || "",
    column: mapPriorityToColumn(priority),
    ticketUrl: row.ticketUrl?.trim() || undefined,
    threadText: row.threadText?.trim() || undefined,
    threadMessages: row.threadMessages,
    internalAssignee1: row.internalAssignee1?.trim() || undefined,
    category: row.category,
    categoryReason: row.categoryReason?.trim() || undefined,
    categoryStatus: row.categoryStatus
  };
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  return headers.findIndex((header) =>
    aliases.some((alias) => header === alias || header.includes(alias))
  );
}

function getCellText(row: Element, index: number): string {
  if (index < 0) {
    return "";
  }

  const cells = Array.from(row.querySelectorAll("td, th"));
  return cells[index]?.textContent?.replace(/\s+/g, " ").trim() || "";
}

function getTicketUrl(row: Element, index: number, documentRef: Document): string {
  if (index < 0) {
    return "";
  }

  const cells = Array.from(row.querySelectorAll("td, th"));
  const link = cells[index]?.querySelector("a[href]") as HTMLAnchorElement | null;
  if (!link) {
    return "";
  }

  try {
    return new URL(link.getAttribute("href") || "", documentRef.baseURI).toString();
  } catch {
    return link.getAttribute("href") || "";
  }
}

export function extractTicketsFromDocument(documentRef: Document): Ticket[] {
  const tables = Array.from(documentRef.querySelectorAll("table"));

  for (const table of tables) {
    const headerRow =
      table.querySelector("thead tr") ||
      Array.from(table.querySelectorAll("tr")).find((row) =>
        Array.from(row.querySelectorAll("th, td")).some((cell) =>
          normalizeHeader(cell.textContent || "").includes("ticket")
        )
      );

    if (!headerRow) {
      continue;
    }

    const headers = Array.from(headerRow.querySelectorAll("th, td")).map((cell) =>
      normalizeHeader(cell.textContent || "")
    );

    const columnIndexes = Object.fromEntries(
      Object.entries(headerAliases).map(([field, aliases]) => [
        field,
        findColumnIndex(headers, aliases)
      ])
    ) as Record<TicketRowField, number>;

    if (columnIndexes.ticket < 0 || columnIndexes.subject < 0) {
      continue;
    }

    const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
    const fallbackRows = Array.from(table.querySelectorAll("tr")).filter(
      (row) => row !== headerRow
    );
    const rows = (bodyRows.length > 0 ? bodyRows : fallbackRows).filter(
      (row) => row !== headerRow
    );

    return rows
      .map((row) =>
        normalizeTicket({
          ticket: getCellText(row, columnIndexes.ticket),
          lastUpdated: getCellText(row, columnIndexes.lastUpdated),
          subject: getCellText(row, columnIndexes.subject),
          from: getCellText(row, columnIndexes.from),
          priority: getCellText(row, columnIndexes.priority),
          assignedTo: getCellText(row, columnIndexes.assignedTo),
          status: getCellText(row, columnIndexes.status),
          dueDate: getCellText(row, columnIndexes.dueDate),
          ticketUrl: getTicketUrl(row, columnIndexes.ticket, documentRef)
        })
      )
      .filter((ticket) => ticket.ticket || ticket.subject !== "(No subject)");
  }

  return [];
}
