import type { Response } from 'express';

/** A small page outside the game. `title` and `body` are HTML and must hold nothing a player or another site wrote. */
export function sendPage(res: Response, status: number, title: string, body: string): void {
  res.status(status).set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
  }).type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${title} — Idle Party RPG</title>
  <link rel="stylesheet" href="/legal.css" />
</head>
<body>
  <nav><a href="/">‹ Go to the game</a></nav>
  <main>
    <h1>${title}</h1>
    ${body}
  </main>
</body>
</html>`);
}
