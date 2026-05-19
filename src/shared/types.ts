export type PriorityColumn = "high" | "emergency" | "normal" | "low";
export type TicketCategory = "content publishing" | "projects" | "others";
export type CategoryFilter = "all" | TicketCategory;
export type CategoryStatus = "pending" | "done" | "error";

export type TicketThreadMessage = {
  author?: string;
  timestamp?: string;
  body: string;
};

export type Ticket = {
  ticket: string;
  lastUpdated: string;
  subject: string;
  from: string;
  priority: string;
  assignedTo: string;
  status: string;
  dueDate: string;
  column: PriorityColumn;
  ticketUrl?: string;
  threadText?: string;
  threadMessages?: TicketThreadMessage[];
  internalAssignee1?: string;
  category?: TicketCategory;
  categoryReason?: string;
  categoryStatus?: CategoryStatus;
};

export type SelectorOverrides = {
  username?: string;
  password?: string;
  submit?: string;
};

export type AppSettings = {
  loginUrl: string;
  ticketsUrl: string;
  username: string;
  openAiModel: string;
  selectorOverrides: SelectorOverrides;
};

export type SettingsInput = AppSettings & {
  password?: string;
  openAiApiKey?: string;
};

export type RefreshResult = {
  tickets: Ticket[];
  extractedAt: string;
  pageCount?: number;
};

export type TicketPageResult = {
  tickets: Ticket[];
  pageNumber: number;
};

export type TicketDetails = {
  ticket: Ticket;
  threadText: string;
  threadMessages: TicketThreadMessage[];
  internalAssignee1?: string;
};

export type TicketEnrichment = {
  ticket: Ticket;
  index: number;
  total: number;
  done: boolean;
  message: string;
};

export type CategorizeStartResult = {
  started: boolean;
  message: string;
  total: number;
  cached: number;
  uncached: number;
};

export type TicketCategoryCacheEntry = {
  category: TicketCategory;
  reason?: string;
  categorizedAt: string;
};

export type TicketChangeSummary = {
  hasChanges: boolean;
  added: string[];
  removed: string[];
  statusChanged: Array<{
    ticket: string;
    from: string;
    to: string;
  }>;
  message: string;
};
