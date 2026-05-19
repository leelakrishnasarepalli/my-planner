import type { TicketDashboardApi } from "../../preload/preload";
import type React from "react";

declare global {
  interface Window {
    ticketDashboard: TicketDashboardApi;
  }

  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        partition?: string;
        allowpopups?: boolean;
      };
    }
  }
}
