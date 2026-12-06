// Local development: Keycloak, the platform API on Postgres and the services on localhost (dev/docker-compose.yml).
// Contains no real keys; safe to commit.
export const environment = {
  production: false,
  // how people sign in (app/services/sign-in-config.ts): the local Keycloak (dev/keycloak); the platform API (functions/src/api/server.ts)
  keycloak: { issuer: 'http://localhost:8180/realms/deepdive', clientId: 'deepdive-app', apiUrl: 'http://localhost:5014' },
  appName: 'Demo',
  timeline:true,
  // 3D model tiler and tile server (services/model-tiler); empty hides the new 3D upload
  modelTilerUrl: 'http://localhost:5012',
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

