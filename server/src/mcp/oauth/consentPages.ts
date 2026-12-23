function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function page(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Idle Party RPG</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #15131a; color: #e8e4f0; font: 15px/1.5 system-ui, sans-serif; }
  main { max-width: 440px; margin: 24px; padding: 28px; background: #221f2b; border: 1px solid #3a3547; border-radius: 12px; }
  h1 { margin: 0 0 12px; font-size: 20px; }
  p { margin: 0 0 12px; }
  code { background: #15131a; padding: 1px 6px; border-radius: 4px; word-break: break-all; }
  ul { margin: 0 0 16px; padding-left: 20px; }
  .actions { display: flex; gap: 12px; margin-top: 20px; }
  button, a.button { flex: 1; padding: 10px 16px; border-radius: 8px; border: 1px solid #3a3547; background: #2d2938; color: inherit; font: inherit; cursor: pointer; text-align: center; text-decoration: none; }
  button.primary, a.primary { background: #c9a227; border-color: #c9a227; color: #15131a; font-weight: 600; }
  .muted { color: #9c95ad; font-size: 13px; }
</style>
</head>
<body><main>${bodyHtml}</main></body>
</html>`;
}

export interface ConsentPageInput {
  pendingId: string;
  clientName: string;
  redirectUri: string;
  accountLabel: string;
  consentPath: string;
}

export function renderConsentPage(input: ConsentPageInput): string {
  let redirectHost = input.redirectUri;
  try {
    redirectHost = new URL(input.redirectUri).host || input.redirectUri;
  } catch {
    // shown as given
  }
  return page('Connect an MCP client', `
    <h1>Connect ${escapeHtml(input.clientName)}?</h1>
    <p><strong>${escapeHtml(input.clientName)}</strong> wants to use the content-authoring tools as <strong>${escapeHtml(input.accountLabel)}</strong>. It will be able to:</p>
    <ul>
      <li>read all game content, drafts and versions</li>
      <li>write content into draft versions</li>
      <li>publish versions and deploy them to the live game</li>
      <li>upload and delete live artwork</li>
    </ul>
    <p class="muted">You'll be sent back to <code>${escapeHtml(redirectHost)}</code>. Only approve a client you just started connecting yourself. You can disconnect it any time from API Tokens in the World Manager.</p>
    <form method="post" action="${escapeHtml(input.consentPath)}">
      <input type="hidden" name="pending" value="${escapeHtml(input.pendingId)}">
      <div class="actions">
        <button type="submit" name="decision" value="deny">Deny</button>
        <button type="submit" name="decision" value="approve" class="primary">Approve</button>
      </div>
    </form>
  `);
}

export function renderSignInPage(appUrl: string): string {
  return page('Sign in first', `
    <h1>Sign in first</h1>
    <p>To connect an MCP client, sign in to Idle Party RPG in this browser with your admin account, then come back to this tab and reload it.</p>
    <div class="actions">
      <a class="button primary" href="${escapeHtml(appUrl)}" target="_blank" rel="noopener">Open the game to sign in</a>
    </div>
  `);
}

export function renderMessagePage(title: string, message: string): string {
  return page(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
}
