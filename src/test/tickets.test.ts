import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { categoryInstruction, defaultOpenAiModel, inferCategoryFromRules } from "../shared/categories.js";
import {
  applyCategoryCache,
  categoryFilters,
  dueDateSortValue,
  extractTicketsFromDocument,
  filterTickets,
  filterTicketsByCategory,
  filterTicketsByNumber,
  mapPriorityToColumn,
  normalizeTicketCategory,
  normalizeTicket,
  priorityColumns,
  sortTicketsByDueDate,
  summarizeTicketChanges,
  ticketsMissingCategoryCache
} from "../shared/tickets.js";
import { createTicketThreadExtractionScript } from "../main/browserScripts.js";

describe("ticket priority mapping", () => {
  it("maps priorities into Kanban columns", () => {
    expect(priorityColumns).toEqual(["emergency", "high", "normal", "low"]);
    expect(mapPriorityToColumn("High")).toBe("high");
    expect(mapPriorityToColumn("Emergency")).toBe("emergency");
    expect(mapPriorityToColumn("Normal")).toBe("normal");
    expect(mapPriorityToColumn("Low")).toBe("low");
    expect(mapPriorityToColumn("Something New")).toBe("normal");
  });

  it("normalizes missing fields without throwing", () => {
    expect(normalizeTicket({ subject: "Update Org Chart" })).toMatchObject({
      ticket: "",
      subject: "Update Org Chart",
      status: "Open",
      priority: "Normal",
      column: "normal"
    });
  });

  it("sorts due dates by future first, then overdue, then month-old, then blank", () => {
    expect(dueDateSortValue("24 days ago")).toBe(-24);
    expect(dueDateSortValue("about a month ago")).toBe(-30);
    expect(dueDateSortValue("in 3 days")).toBe(3);

    const sorted = sortTicketsByDueDate([
      normalizeTicket({ ticket: "5", subject: "E", dueDate: "-" }),
      normalizeTicket({ ticket: "3", subject: "C", dueDate: "4 days ago" }),
      normalizeTicket({ ticket: "4", subject: "D", dueDate: "about a month ago" }),
      normalizeTicket({ ticket: "1", subject: "A", dueDate: "in 3 days" }),
      normalizeTicket({ ticket: "2", subject: "B", dueDate: "in 10 days" })
    ]);

    expect(sorted.map((ticket) => ticket.ticket)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("filters by partial ticket number and restores all tickets for an empty query", () => {
    const tickets = [
      normalizeTicket({ ticket: "86000001", subject: "A" }),
      normalizeTicket({ ticket: "85100001", subject: "B" })
    ];

    expect(filterTicketsByNumber(tickets, "860")).toEqual([tickets[0]]);
    expect(filterTicketsByNumber(tickets, "")).toEqual(tickets);
  });

  it("filters by category and ticket number together", () => {
    expect(categoryFilters).toEqual(["all", "content publishing", "projects", "others"]);
    const tickets = [
      normalizeTicket({ ticket: "86000001", subject: "A", category: "content publishing" }),
      normalizeTicket({ ticket: "85100001", subject: "B", category: "projects" }),
      normalizeTicket({ ticket: "84000001", subject: "C", category: "others" })
    ];

    expect(normalizeTicketCategory("Projects")).toBe("projects");
    expect(normalizeTicketCategory("Unexpected")).toBe("others");
    expect(filterTicketsByCategory(tickets, "projects")).toEqual([tickets[1]]);
    expect(filterTickets(tickets, "86", "content publishing")).toEqual([tickets[0]]);
    expect(filterTickets(tickets, "", "all")).toEqual(tickets);
  });

  it("applies saved categories without changing uncached tickets", () => {
    const tickets = [
      normalizeTicket({ ticket: "86000001", subject: "A" }),
      normalizeTicket({ ticket: "85100001", subject: "B" })
    ];

    const cached = applyCategoryCache(tickets, {
      "86000001": {
        category: "projects",
        reason: "Saved earlier",
        categorizedAt: "2026-05-07T00:00:00.000Z"
      }
    });

    expect(cached[0]).toMatchObject({
      category: "projects",
      categoryReason: "Saved earlier",
      categoryStatus: "done"
    });
    expect(cached[1].category).toBeUndefined();
    expect(
      ticketsMissingCategoryCache(tickets, {
        "86000001": {
          category: "projects",
          reason: "Saved earlier",
          categorizedAt: "2026-05-07T00:00:00.000Z"
        }
      }).map((ticket) => ticket.ticket)
    ).toEqual(["85100001"]);
    expect(
      ticketsMissingCategoryCache(tickets, {
        "86000001": {
          category: "projects",
          categorizedAt: "2026-05-07T00:00:00.000Z"
        },
        "85100001": {
          category: "others",
          categorizedAt: "2026-05-07T00:00:00.000Z"
        }
      })
    ).toEqual([]);
  });

  it("summarizes refresh changes for notifications", () => {
    const previous = [
      normalizeTicket({ ticket: "1", subject: "A", status: "Open" }),
      normalizeTicket({ ticket: "2", subject: "B", status: "Open" })
    ];
    const next = [
      normalizeTicket({ ticket: "1", subject: "A", status: "WIP" }),
      normalizeTicket({ ticket: "3", subject: "C", status: "Open" })
    ];

    const summary = summarizeTicketChanges(previous, next);

    expect(summary.hasChanges).toBe(true);
    expect(summary.added).toEqual(["3"]);
    expect(summary.removed).toEqual(["2"]);
    expect(summary.statusChanged).toEqual([{ ticket: "1", from: "Open", to: "WIP" }]);
    expect(summarizeTicketChanges(next, next).hasChanges).toBe(false);
  });

  it("uses the configured default OpenAI model and corrected category rules", () => {
    expect(defaultOpenAiModel).toBe("gpt-5-mini");
    expect(categoryInstruction).toContain("access events");
    expect(categoryInstruction).toContain("undelivered mail returned to sender");

    expect(
      inferCategoryFromRules(normalizeTicket({ subject: "Access events poster and banner request" }), "")
    ).toBe("content publishing");
    expect(
      inferCategoryFromRules(normalizeTicket({ subject: "Undelivered mail returned to sender" }), "")
    ).toBe("others");
    expect(
      inferCategoryFromRules(normalizeTicket({ subject: "Missed out tickets from last week" }), "")
    ).toBe("others");
  });
});

describe("header-based ticket table extraction", () => {
  it("extracts tickets from a visible dashboard table", () => {
    const dom = new JSDOM(`
      <table>
        <thead>
          <tr>
            <th></th>
            <th>Ticket</th>
            <th>Last Updated</th>
            <th>Subject</th>
            <th>From</th>
            <th>Priority</th>
            <th>Assigned To</th>
            <th>Status</th>
            <th>Due Date</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><input type="checkbox" /></td>
            <td>86500001</td>
            <td>5/7/26 2:46 PM</td>
            <td>Update Org Chart</td>
            <td>Ajit Nayak</td>
            <td>Normal</td>
            <td>TechOps Agent</td>
            <td>Open</td>
            <td>in 3 days</td>
          </tr>
          <tr>
            <td><input type="checkbox" /></td>
            <td>85100001</td>
            <td>5/7/26 11:53 AM</td>
            <td>Update to Volunteer Services</td>
            <td>Ajit Nayak</td>
            <td>Normal</td>
            <td></td>
            <td>WIP</td>
            <td>3 days ago</td>
          </tr>
          <tr>
            <td><input type="checkbox" /></td>
            <td>84000001</td>
            <td>5/1/26 9:00 AM</td>
            <td>Closed example</td>
            <td>Alison Munro</td>
            <td>Low</td>
            <td>TechOps Agent</td>
            <td>Resolved</td>
            <td></td>
          </tr>
        </tbody>
      </table>
    `);

    const tickets = extractTicketsFromDocument(dom.window.document);

    expect(tickets).toHaveLength(3);
    expect(tickets[0]).toMatchObject({
      ticket: "86500001",
      subject: "Update Org Chart",
      from: "Ajit Nayak",
      priority: "Normal",
      assignedTo: "TechOps Agent",
      status: "Open",
      dueDate: "in 3 days",
      column: "normal"
    });
    expect(tickets[1].column).toBe("normal");
    expect(tickets[2].column).toBe("low");
  });

  it("captures the ticket detail URL from the ticket link", () => {
    const dom = new JSDOM(
      `
        <table>
          <tr><th>Ticket</th><th>Subject</th></tr>
          <tr>
            <td><a href="/scp/tickets.php?id=86500001">86500001</a></td>
            <td>Update Org Chart</td>
          </tr>
        </table>
      `,
      { url: "https://helpdesk.example.org/scp/index.php" }
    );

    const tickets = extractTicketsFromDocument(dom.window.document);

    expect(tickets[0].ticketUrl).toBe("https://helpdesk.example.org/scp/tickets.php?id=86500001");
  });

  it("returns an empty list when no ticket table is present", () => {
    const dom = new JSDOM("<main><p>No table here</p></main>");
    expect(extractTicketsFromDocument(dom.window.document)).toEqual([]);
  });
});

describe("ticket detail extraction", () => {
  it("extracts visible ticket thread messages", () => {
    const dom = new JSDOM(
      `
      <section id="ticketThread">
        <dl>
          <dt>Internal Assignee 1</dt>
          <dd>TechOps Agent</dd>
        </dl>
        <article class="thread-entry">
          <h3>Ajit Nayak</h3>
          <time>5/7/26 2:46 PM</time>
          <div class="thread-body">Please update the organization chart.</div>
        </article>
        <article class="thread-entry">
          <h3>TechOps</h3>
          <time>5/7/26 3:01 PM</time>
          <div class="thread-body">We are reviewing this request.</div>
        </article>
      </section>
    `,
      { runScripts: "outside-only" }
    );

    const result = dom.window.eval(createTicketThreadExtractionScript()) as {
      threadText: string;
      threadMessages: Array<{ author?: string; timestamp?: string; body: string }>;
      internalAssignee1?: string;
    };

    expect(result.threadMessages).toHaveLength(2);
    expect(result.internalAssignee1).toBe("TechOps Agent");
    expect(result.threadMessages[0]).toMatchObject({
      author: "Ajit Nayak",
      timestamp: "5/7/26 2:46 PM",
      body: "Please update the organization chart."
    });
    expect(result.threadText).toContain("We are reviewing this request.");
  });
});
