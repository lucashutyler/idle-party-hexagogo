import 'express-session';

declare module 'express-session' {
  interface SessionData {
    email?: string;
    username?: string;
    /** Only a guest from another world has one, and no email. */
    visitId?: string;
    /** When this session id was issued; absent on a session older than rotation. */
    sidIssuedAt?: number;
    /** On an id that has been replaced: the id that took over. */
    rotatedTo?: string;
    /** On a new id until a browser has sent it: the id it replaced. */
    rotatedFrom?: string;
    /** Never stored: set on a session read through a replaced id. */
    currentId?: string;
  }
}
