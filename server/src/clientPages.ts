import fs from 'fs/promises';
import path from 'path';
import express from 'express';

const PREVIEW_IMAGE = /(<meta property="og:image" content=")\/(?!\/)/;

/** Link previews need the picture's full address, and each instance has its own. */
export function withPreviewAddress(html: string, appUrl: string | undefined): string {
  const url = appUrl?.trim();
  if (!url || !URL.canParse(url)) return html;
  const origin = new URL(url).origin;
  return html.replace(PREVIEW_IMAGE, (_, start: string) => `${start}${origin}/`);
}

/** Serve the built client: its files, admin.html under /admin, and index.html everywhere else. */
export function mountClient(app: express.Express, clientDist: string, appUrl: string | undefined): void {
  const sendGamePage: express.RequestHandler = (_req, res, next) => {
    fs.readFile(path.join(clientDist, 'index.html'), 'utf8')
      .then(html => { res.set('Cache-Control', 'public, max-age=0').type('html').send(withPreviewAddress(html, appUrl)); })
      .catch(next);
  };
  app.get('/index.html', sendGamePage);
  app.use(express.static(clientDist, { index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/admin')) res.sendFile(path.join(clientDist, 'admin.html'));
    else sendGamePage(req, res, next);
  });
}
