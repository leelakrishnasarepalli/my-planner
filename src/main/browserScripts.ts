import type { SelectorOverrides } from "../shared/types.js";

export function createLoginScript(
  username: string,
  password: string,
  overrides: SelectorOverrides
): string {
  return `
    (() => {
      const username = ${JSON.stringify(username)};
      const password = ${JSON.stringify(password)};
      const overrides = ${JSON.stringify(overrides)};

      const visible = (el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && (!rect || (rect.width > 0 && rect.height > 0));
      };

      const first = (selectors) => {
        for (const selector of selectors.filter(Boolean)) {
          const el = document.querySelector(selector);
          if (el && visible(el)) return el;
        }
        return null;
      };

      const textInput = first([
        overrides.username,
        "input[name='userid']",
        "input[name='user_id']",
        "input[name='login']",
        "input[id*='login' i]",
        "input[name='username']",
        "input[name='user']",
        "input[name='email']",
        "input[id*='user' i]",
        "input[id*='email' i]",
        "input[type='email']",
        "input[type='text']"
      ]);

      const passwordInput = first([
        overrides.password,
        "input[name='passwd']",
        "input[name='pass']",
        "input[name='password']",
        "input[id*='password' i]",
        "input[id*='passwd' i]",
        "input[type='password']"
      ]);

      if (!textInput || !passwordInput) {
        return { ok: false, reason: "Could not find username/password fields.", fieldsFound: false };
      }

      const setValue = (el, value) => {
        el.focus();
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };

      setValue(textInput, username);
      setValue(passwordInput, password);

      const submit = first([
        overrides.submit,
        "button[type='submit']",
        "input[type='submit']",
        "button[id*='login' i]",
        "button[name*='login' i]"
      ]);

      if (submit) {
        submit.click();
        return { ok: true, submitted: "button" };
      }

      const form = passwordInput.closest("form") || textInput.closest("form");
      if (form) {
        form.requestSubmit ? form.requestSubmit() : form.submit();
        return { ok: true, submitted: "form" };
      }

      passwordInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return { ok: true, submitted: "enter" };
    })();
  `;
}

export function createExtractionScript(): string {
  return `
    (() => {
      const headerAliases = {
        ticket: ["ticket", "id", "number"],
        lastUpdated: ["last updated", "updated", "modified"],
        subject: ["subject", "title", "summary"],
        from: ["from", "requester", "opened by", "created by"],
        priority: ["priority", "severity"],
        assignedTo: ["assigned to", "assignee", "owner"],
        status: ["status", "state"],
        dueDate: ["due date", "due", "deadline"]
      };

      const normalizeHeader = (value) => value.replace(/\\s+/g, " ").trim().toLowerCase();
      const mapPriorityToColumn = (priority) => {
        const normalized = String(priority || "").trim().toLowerCase();
        if (normalized.includes("emergency")) return "emergency";
        if (normalized.includes("high")) return "high";
        if (normalized.includes("low")) return "low";
        return "normal";
      };
      const findColumnIndex = (headers, aliases) =>
        headers.findIndex((header) => aliases.some((alias) => header === alias || header.includes(alias)));
      const getCellText = (row, index) => {
        if (index < 0) return "";
        const cells = Array.from(row.querySelectorAll("td, th"));
        return cells[index] ? cells[index].textContent.replace(/\\s+/g, " ").trim() : "";
      };
      const getTicketUrl = (row, index) => {
        if (index < 0) return "";
        const cells = Array.from(row.querySelectorAll("td, th"));
        const link = cells[index] ? cells[index].querySelector("a[href]") : null;
        if (!link) return "";
        try {
          return new URL(link.getAttribute("href") || "", document.baseURI).toString();
        } catch {
          return link.getAttribute("href") || "";
        }
      };
      const normalizeTicket = (row) => {
        const status = (row.status || "Open").trim() || "Open";
        const priority = (row.priority || "Normal").trim() || "Normal";
        return {
          ticket: (row.ticket || "").trim(),
          lastUpdated: (row.lastUpdated || "").trim(),
          subject: (row.subject || "").trim() || "(No subject)",
          from: (row.from || "").trim(),
          priority,
          assignedTo: (row.assignedTo || "").trim(),
          status,
          dueDate: (row.dueDate || "").trim(),
          column: mapPriorityToColumn(priority),
          ticketUrl: (row.ticketUrl || "").trim() || undefined
        };
      };

      for (const table of Array.from(document.querySelectorAll("table"))) {
        const rows = Array.from(table.querySelectorAll("tr"));
        const headerRow = table.querySelector("thead tr") || rows.find((row) =>
          Array.from(row.querySelectorAll("th, td")).some((cell) =>
            normalizeHeader(cell.textContent || "").includes("ticket")
          )
        );
        if (!headerRow) continue;

        const headers = Array.from(headerRow.querySelectorAll("th, td")).map((cell) =>
          normalizeHeader(cell.textContent || "")
        );
        const indexes = Object.fromEntries(
          Object.entries(headerAliases).map(([field, aliases]) => [field, findColumnIndex(headers, aliases)])
        );
        if (indexes.ticket < 0 || indexes.subject < 0) continue;

        const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
        const dataRows = (bodyRows.length ? bodyRows : rows.filter((row) => row !== headerRow)).filter((row) => row !== headerRow);
        return dataRows
          .map((row) => normalizeTicket({
            ticket: getCellText(row, indexes.ticket),
            lastUpdated: getCellText(row, indexes.lastUpdated),
            subject: getCellText(row, indexes.subject),
            from: getCellText(row, indexes.from),
            priority: getCellText(row, indexes.priority),
            assignedTo: getCellText(row, indexes.assignedTo),
            status: getCellText(row, indexes.status),
            dueDate: getCellText(row, indexes.dueDate),
            ticketUrl: getTicketUrl(row, indexes.ticket)
          }))
          .filter((ticket) => ticket.ticket || ticket.subject !== "(No subject)");
      }

      return [];
    })();
  `;
}

export function createTicketThreadExtractionScript(): string {
  return `
    (() => {
      const normalize = (value) => String(value || "").replace(/\\s+/g, " ").trim();
      const isVisible = (el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const hasNoLayoutEngineBox = rect.width === 0 && rect.height === 0 && el.getClientRects().length === 0;
        return style.display !== "none" && style.visibility !== "hidden" && (hasNoLayoutEngineBox || (rect.width > 0 && rect.height > 0));
      };
      const messageSelectors = [
        ".thread-entry",
        ".thread_item",
        ".thread-item",
        ".message",
        ".response",
        ".note",
        ".ticket-thread article",
        "#ticketThread article",
        "#thread .entry",
        "#ticket_thread .entry"
      ];
      const messageNodes = Array.from(document.querySelectorAll(messageSelectors.join(","))).filter(isVisible);
      const messages = messageNodes
        .map((node) => {
          const author = normalize(
            node.querySelector(".author, .header .name, .poster, .pull-left, h3, h4")?.textContent || ""
          );
          const timestamp = normalize(
            node.querySelector("time, .timestamp, .date, .created, .header .faded")?.textContent || ""
          );
          const body =
            normalize(
              node.querySelector(".body, .thread-body, .message, .text, .content, .entry-body")?.textContent || ""
            ) || normalize(node.textContent || "");
          return { author, timestamp, body };
        })
        .filter((message) => message.body.length > 0);

      const findLabelValue = (labels) => {
        const normalizedLabels = labels.map((label) => normalize(label).toLowerCase());
        const allNodes = Array.from(document.querySelectorAll("th, td, dt, dd, label, div, span, p"));

        for (const node of allNodes) {
          const text = normalize(node.textContent || "");
          const lower = text.toLowerCase().replace(/:$/, "");
          if (!normalizedLabels.includes(lower)) continue;

          if (node.tagName === "DT") {
            const dd = node.nextElementSibling;
            if (dd && dd.tagName === "DD") return normalize(dd.textContent || "");
          }

          const sibling = node.nextElementSibling;
          if (sibling) {
            const value = normalize(sibling.textContent || "");
            if (value && !normalizedLabels.includes(value.toLowerCase().replace(/:$/, ""))) return value;
          }

          const parent = node.parentElement;
          if (parent) {
            const cells = Array.from(parent.querySelectorAll("th, td"));
            const index = cells.indexOf(node);
            if (index >= 0 && cells[index + 1]) return normalize(cells[index + 1].textContent || "");
          }
        }

        const bodyText = document.body.textContent || "";
        const escapeRegex = (value) => value.replace(/[-/\\\\^$*+?.()|[\\]{}]/g, "\\\\$&");
        for (const label of labels) {
          const match = bodyText.match(new RegExp(escapeRegex(label) + "\\\\s*:?\\\\s*([^\\\\n\\\\r]+)", "i"));
          if (match) return normalize(match[1]);
        }

        return "";
      };

      const internalAssignee1 = findLabelValue([
        "Internal Assignee 1",
        "Internal Assignee1",
        "Internal Assignee"
      ]);

      const containers = [
        "#ticketThread",
        "#thread",
        "#ticket_thread",
        ".ticket-thread",
        ".thread",
        "#ticket-view",
        "#content",
        "main",
        "body"
      ];
      const fallbackContainer = containers
        .map((selector) => document.querySelector(selector))
        .find((node) => node && isVisible(node));
      const fallbackText = normalize(fallbackContainer?.textContent || document.body.textContent || "");
      const threadText = messages.length
        ? messages.map((message) => [message.author, message.timestamp, message.body].filter(Boolean).join("\\n")).join("\\n\\n")
        : fallbackText;

      return {
        threadText,
        threadMessages: messages,
        internalAssignee1
      };
    })();
  `;
}

export function createClickNextPageScript(): string {
  return `
    (() => {
      const normalize = (value) => String(value || "").replace(/\\s+/g, " ").trim();
      const isVisible = (el) => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      };

      const bodyText = normalize(document.body.textContent || "");
      const currentMatch = bodyText.match(/Page:\\s*\\[(\\d+)\\]/i);
      const current = currentMatch ? Number(currentMatch[1]) : null;
      const nextNumber = current ? String(current + 1) : null;

      const links = Array.from(document.querySelectorAll("a, button")).filter(isVisible);
      const nextLink = links.find((el) => {
        const text = normalize(el.textContent || el.value || "");
        if (nextNumber && text === nextNumber) return true;
        return /^next$/i.test(text) || /next/i.test(el.getAttribute("aria-label") || "");
      });

      if (!nextLink) {
        return { clicked: false, current };
      }

      nextLink.click();
      return { clicked: true, current, next: nextNumber ? Number(nextNumber) : null };
    })();
  `;
}
