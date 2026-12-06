/**
 * Outgoing calls without Node's 5-second idle limit (found 2026-11-19).
 *
 * Since Node 19 the default agents keep connections alive with a 5 s socket timeout, and axios takes a socket's timeout
 * for its own: a call to a service that takes longer than 5 s to answer (the photogrammetry photo check downloading 48
 * originals) was cut at 5 s as "timeout of 180000ms exceeded", whatever timeout the call set. These agents keep
 * connections alive with no idle limit of their own; each call's `timeout` is what limits it. Imported first by the
 * API server and the jobs worker.
 */
import * as http from 'http';
import * as https from 'https';

const axios = require('axios');

axios.defaults.httpAgent = new http.Agent({ keepAlive: true });
axios.defaults.httpsAgent = new https.Agent({ keepAlive: true });
