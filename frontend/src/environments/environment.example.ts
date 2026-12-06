// Copy to environment.ts and environment.prod.ts and fill in real values.
// Those two files are git-ignored; never commit real keys.
export const environment = {
  production: true,
  // how people sign in (app/services/sign-in-config.ts): the organisation's Keycloak realm and the platform API's address
  keycloak: { issuer: 'https://sign-in.example.com/realms/deepdive', clientId: 'deepdive-app', apiUrl: 'https://api.example.com' },
  appName: 'Demo',
  // every map in the app (shared/location-picker.ts): OpenStreetMap's tiles and Nominatim when left out; point them
  // at your own tile server and Nominatim to keep searches and map views in house (on premises, sovereignty)
  // maps: { tiles: 'https://tiles.example.com/{z}/{x}/{y}.png', attribution: '&copy; OpenStreetMap contributors', geocoder: 'https://nominatim.example.com' },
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

