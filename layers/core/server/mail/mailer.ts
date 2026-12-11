/** One email, in plain text and HTML. */
export interface MailMessage {
  to: string
  subject: string
  text: string
  html: string
}

/** Sends email. Throws when the message could not be handed to the provider. */
export interface Mailer {
  send(message: MailMessage): Promise<void>
}

/** Escapes text for HTML bodies; names and addresses come from users. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!)
}
