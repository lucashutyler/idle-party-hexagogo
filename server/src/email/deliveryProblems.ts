import type { EmailProblem } from '../auth/AccountStore.js';

export interface DeliveryProblem {
  email: string;
  problem: EmailProblem['kind'];
}

interface SesEvent {
  notificationType?: unknown;
  eventType?: unknown;
  bounce?: { bounceType?: unknown; bouncedRecipients?: unknown };
  complaint?: { complaintFeedbackType?: unknown; complainedRecipients?: unknown };
}

/** The addresses an SES event says to stop mailing. A bounce that may pass, such as a full mailbox, is none. */
export function readDeliveryProblems(message: string): DeliveryProblem[] {
  let event: SesEvent | null;
  try {
    event = JSON.parse(message) as SesEvent | null;
  } catch {
    return [];
  }
  const type = event?.notificationType ?? event?.eventType;
  if (type === 'Bounce' && event?.bounce?.bounceType === 'Permanent') {
    return addressesIn(event.bounce.bouncedRecipients).map(email => ({ email, problem: 'bounce' }));
  }
  if (type === 'Complaint' && event?.complaint && event.complaint.complaintFeedbackType !== 'not-spam') {
    return addressesIn(event.complaint.complainedRecipients).map(email => ({ email, problem: 'complaint' }));
  }
  return [];
}

function addressesIn(recipients: unknown): string[] {
  if (!Array.isArray(recipients)) return [];
  return recipients.flatMap((recipient: { emailAddress?: unknown } | null) => {
    const address = recipient?.emailAddress;
    if (typeof address !== 'string') return [];
    return [(/<([^<>]+)>\s*$/.exec(address)?.[1] ?? address).trim().toLowerCase()];
  });
}
