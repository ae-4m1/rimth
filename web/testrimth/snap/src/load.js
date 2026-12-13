'use strict';
const fs = require('fs');
const path = require('path');
const DATA = path.join(__dirname, '..', 'data');

function loadGrid() { return JSON.parse(fs.readFileSync(path.join(DATA, 'grid.json'), 'utf8')); }

function loadWeather() {
  const d = JSON.parse(fs.readFileSync(path.join(DATA, 'raw', 'weather.json'), 'utf8')).daily;
  const fill = a => { let last = a.find(v => v != null) || 0; return a.map(v => (v == null ? last : (last = v))); };
  return {
    time: d.time, tmax: fill(d.temperature_2m_max), tmin: fill(d.temperature_2m_min), rh: fill(d.relative_humidity_2m_mean),
    rain: d.precipitation_sum.map(v => v || 0), wind: fill(d.wind_speed_10m_max), wdir: fill(d.wind_direction_10m_dominant),
    rs: fill(d.shortwave_radiation_sum), et0: fill(d.et0_fao_evapotranspiration),
  };
}
module.exports = { loadGrid, loadWeather, DATA };
