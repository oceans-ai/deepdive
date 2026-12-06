/**
 * The environmental measurements kept for every placed asset (docs/ENVIRONMENT.md; the plan: memory environment-data-plan):
 * a broad core set for all kinds of asset, because what degrades an asset is to be learned, not assumed. Marine values
 * are fetched for every place and kept where the sea gives some (none inland).
 *
 *   key       our name (the same whatever the provider)
 *   api       which Open-Meteo service gives it: weather (archive and forecast), air (CAMS air quality), marine
 *   om        Open-Meteo's name for it
 *   sum       a day's total is meaningful (rain, snow), not only its min/max/mean
 */
export type EnvApi = 'weather' | 'air' | 'marine';
export interface EnvVariable { key: string; api: EnvApi; om: string; unit: string; label: string; group: string; sum?: boolean; }

export const ENV_VARIABLES: EnvVariable[] = [
  { key: 'temp', api: 'weather', om: 'temperature_2m', unit: '°C', label: 'Air temperature', group: 'Heat and cold' },
  { key: 'rh', api: 'weather', om: 'relative_humidity_2m', unit: '%', label: 'Relative humidity', group: 'Moisture' },
  { key: 'dew', api: 'weather', om: 'dew_point_2m', unit: '°C', label: 'Dew point', group: 'Moisture' },
  { key: 'precip', api: 'weather', om: 'precipitation', unit: 'mm', label: 'Precipitation', group: 'Rain and snow', sum: true },
  { key: 'rain', api: 'weather', om: 'rain', unit: 'mm', label: 'Rain', group: 'Rain and snow', sum: true },
  { key: 'snowfall', api: 'weather', om: 'snowfall', unit: 'cm', label: 'Snowfall', group: 'Rain and snow', sum: true },
  { key: 'snowDepth', api: 'weather', om: 'snow_depth', unit: 'm', label: 'Snow depth', group: 'Rain and snow' },
  { key: 'code', api: 'weather', om: 'weather_code', unit: 'WMO code', label: 'Weather (WMO code)', group: 'Weather' },
  { key: 'pressure', api: 'weather', om: 'pressure_msl', unit: 'hPa', label: 'Pressure (sea level)', group: 'Weather' },
  { key: 'cloud', api: 'weather', om: 'cloud_cover', unit: '%', label: 'Cloud cover', group: 'Weather' },
  { key: 'wind', api: 'weather', om: 'wind_speed_10m', unit: 'm/s', label: 'Wind (10 m)', group: 'Wind' },
  { key: 'wind100', api: 'weather', om: 'wind_speed_100m', unit: 'm/s', label: 'Wind (100 m)', group: 'Wind' },
  { key: 'windDir', api: 'weather', om: 'wind_direction_10m', unit: '°', label: 'Wind direction', group: 'Wind' },
  { key: 'gust', api: 'weather', om: 'wind_gusts_10m', unit: 'm/s', label: 'Gusts (10 m)', group: 'Wind' },
  { key: 'solar', api: 'weather', om: 'shortwave_radiation', unit: 'W/m²', label: 'Solar radiation', group: 'Sun and UV' },
  { key: 'soil', api: 'weather', om: 'soil_moisture_0_to_7cm', unit: 'm³/m³', label: 'Soil moisture', group: 'Ground' },
  { key: 'uv', api: 'air', om: 'uv_index', unit: 'index', label: 'UV index', group: 'Sun and UV' },
  { key: 'dust', api: 'air', om: 'dust', unit: 'µg/m³', label: 'Dust', group: 'Dust and air' },
  { key: 'pm10', api: 'air', om: 'pm10', unit: 'µg/m³', label: 'PM10', group: 'Dust and air' },
  { key: 'pm25', api: 'air', om: 'pm2_5', unit: 'µg/m³', label: 'PM2.5', group: 'Dust and air' },
  { key: 'aod', api: 'air', om: 'aerosol_optical_depth', unit: '', label: 'Aerosol optical depth', group: 'Dust and air' },
  { key: 'so2', api: 'air', om: 'sulphur_dioxide', unit: 'µg/m³', label: 'Sulphur dioxide', group: 'Chemical attack' },
  { key: 'no2', api: 'air', om: 'nitrogen_dioxide', unit: 'µg/m³', label: 'Nitrogen dioxide', group: 'Chemical attack' },
  { key: 'o3', api: 'air', om: 'ozone', unit: 'µg/m³', label: 'Ozone', group: 'Chemical attack' },
  { key: 'wave', api: 'marine', om: 'wave_height', unit: 'm', label: 'Wave height', group: 'Sea' },
  { key: 'wavePeriod', api: 'marine', om: 'wave_period', unit: 's', label: 'Wave period', group: 'Sea' },
  { key: 'waveDir', api: 'marine', om: 'wave_direction', unit: '°', label: 'Wave direction', group: 'Sea' },
  { key: 'sst', api: 'marine', om: 'sea_surface_temperature', unit: '°C', label: 'Sea surface temperature', group: 'Sea' },
];
