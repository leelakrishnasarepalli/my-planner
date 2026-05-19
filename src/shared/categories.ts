import type { Ticket, TicketCategory } from "./types.js";

export const defaultOpenAiModel = "gpt-5-mini";

export const categoryInstruction =
  "Classify helpdesk tickets into exactly one category. " +
  "Content publishing includes access events, posters, banners, create or update event requests, meeting requests, page content additions or updates, operations organization page work, organization chart updates, and volunteer services page work. " +
  "Others includes undelivered mail returned to sender, missed out tickets, unclear requests, and anything that does not fit the other categories. " +
  "Projects includes creating or removing email accounts, access requests, disabled accounts, Zoom recordings, offboarding requests, and onboarding requests unless the request is explicitly covered by content publishing or others.";

export function inferCategoryFromRules(ticket: Pick<Ticket, "subject" | "from" | "status">, threadText: string): TicketCategory {
  const text = `${ticket.subject} ${ticket.from} ${ticket.status} ${threadText}`.toLowerCase();

  if (/undelivered mail|returned to sender|missed out|missed-out|missedout/.test(text)) {
    return "others";
  }

  if (
    /access event|access events|poster|posters|banner|banners|create .*event|event request|meeting request|operations organization|organization page|org chart|volunteer services|add .*content|update .*content|content .*page|publishing/.test(
      text
    )
  ) {
    return "content publishing";
  }

  if (
    /email account|mail account|get access|access request|disable.*account|disabled account|zoom recording|recording|offboarding|onboarding/.test(
      text
    )
  ) {
    return "projects";
  }

  return "others";
}
