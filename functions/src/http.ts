/**
 * Agents for calls to our services that can take minutes. Node 20's default agents keep sockets alive and drop one
 * after 5 s without data, which axios reports as its own timeout ("timeout of …ms exceeded") however long that is;
 * fresh agents have no socket timeout, so the request's own timeout applies.
 */
import * as http from 'http';
import * as https from 'https';

export const longCall = { httpAgent: new http.Agent(), httpsAgent: new https.Agent() };

/** How long calls to our services that work through a whole data set may take. */
export const LONG_CALL_MS = 3500 * 1000;
