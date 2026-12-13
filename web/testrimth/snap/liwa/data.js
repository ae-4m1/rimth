'use strict';
// Load the Liwa data shared by the evolution thread and the server (live simulation)
const fs = require('fs'), path = require('path');
const D = process.env.LIWA_DATA || path.join(__dirname, 'data');
const HOT_BIAS = +(process.env.TMAX_HOT_BIAS || 3);
// ERA5 (0.25 deg grid) underestimates hot peaks over the Liwa dunes: a transparent correction of the hot tail only: +HOT_BIAS x clamp((tmax-40)/7, 0, 1)
function loadWeather() {
  const d = JSON.parse(fs.readFileSync(path.join(D, 'raw', 'weather.json'), 'utf8')).daily;
  const wd = JSON.parse(fs.readFileSync(path.join(D, 'raw', 'wind_dp.json'), 'utf8')).daily;
  const dpBy = new Map(wd.time.map((t, i) => [t, wd.dp[i]]));
  const fill = a => { let last = a.find(v => v != null) || 0; return a.map(v => (v == null ? last : (last = v))); };
  const tmax0 = fill(d.temperature_2m_max);
  return { time: d.time, tmax0, tmax: tmax0.map(t => t + HOT_BIAS * Math.min(1, Math.max(0, (t - 40) / 7))), rh: fill(d.relative_humidity_2m_mean),
    rain: d.precipitation_sum.map(v => v || 0), et0: fill(d.et0_fao_evapotranspiration), dp: d.time.map(t => dpBy.get(t) || 0) };
}
const loadGrid = () => JSON.parse(fs.readFileSync(path.join(D, 'grid.json'), 'utf8'));
module.exports = { D, HOT_BIAS, loadWeather, loadGrid };
