// An installation (deploy/: `deepdive install`): its addresses come from /config.json when the app starts, so the
// same build serves any address. Contains no keys; safe to commit.
export const environment = {
  production: true,
  // read when the app starts (src/main.ts): the installation's own addresses, served by its web server at /config.json
  // (deploy/web/Caddyfile), so one build serves any address
  runtimeConfig: '/config.json',
  // how people sign in (app/services/sign-in-config.ts) and the platform API's address: both from /config.json
  keycloak: { issuer: '', clientId: 'deepdive-app', apiUrl: '' },
  appName: 'deepdive',
  timeline:true,
  // 3D model tiler and tile server (services/model-tiler); empty hides the new 3D upload
  modelTilerUrl: '',
  modelSize: 600,
  severityLevels: [{
    level: 1,
    color: '#b4e6fd'
  }, {
    level: 2,
    color: '#5cbfed'
  }, {
    level: 3,
    color: '#007eb9'
  }, {
    level: 4,
    color: '#fdeb69'
  }, {
    level: 5,
    color: '#f7dd25'
  }, {
    level: 6,
    color: '#e39a16'
  }, {
    level: 7,
    color: '#c7953a'
  }, {
    level: 8,
    color: '#f17c7c'
  }, {
    level: 9,
    color: '#ff4f4f'
  }, {
    level: 10,
    color: '#d30808'
  }]
};

