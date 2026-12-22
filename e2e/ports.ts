export const WEB_PORT = Number(process.env.E2E_PORT ?? 4310);
export const GAME_PORT = WEB_PORT + 1;
export const BASE_URL = `http://localhost:${WEB_PORT}`;
