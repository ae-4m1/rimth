"""Rimth /testrimth GPU screening worker (Liwa - Mzaira'a only).
Runs fully in RAM: streamed into python via stdin, no files are written (python -B, no cache, no logs on disk).
Pulls one task at a time from kfntest.com/testrimth. Stage 1: every species/row/density/amendment configuration
across historical + live-forecast scenarios (2 years). Stage 2: the top 16 of stage 1 across 1000 full 5-year
scenarios. Both are batched FP16 tensor programs that return ranking scores only. The server re-verifies the top candidates with the exact Liwa engine and
the gen 8093 NEAT champion; nothing computed here is shown to users as a final number.
Stop with Ctrl+C."""
import json, os, sys, time, socket, urllib.request, urllib.error

BASE = os.environ.get('TR_BASE', 'https://kfntest.com/testrimth')
TOKEN = os.environ.get('TR_TOKEN', '')
ALLOW_CPU = os.environ.get('TR_ALLOW_CPU') == '1'
VERSION = 'tr-gpu-3'

try:
	import torch
except Exception as e:
	print('PyTorch is required (pip install torch with CUDA).', e); sys.exit(1)

if torch.cuda.is_available():
	DEV = torch.device('cuda'); DT = torch.float16; NAME = torch.cuda.get_device_name(0)
elif ALLOW_CPU:
	DEV = torch.device('cpu'); DT = torch.float32; NAME = 'CPU test (' + socket.gethostname()[:20] + ')'
else:
	print('No CUDA device visible to PyTorch. Exiting.'); sys.exit(1)
torch.set_grad_enabled(False)


def req(method, path, body=None, timeout=40):
	data = json.dumps(body).encode() if body is not None else None
	r = urllib.request.Request(BASE + path, data=data, method=method, headers={'X-TR-Token': TOKEN, 'X-Device': NAME[:60], 'X-Worker': VERSION, 'Content-Type': 'application/json'})
	try:
		with urllib.request.urlopen(r, timeout=timeout) as x:
			if x.status == 204: return None
			return json.loads(x.read().decode())
	except urllib.error.HTTPError as e:
		if e.code == 204: return None
		raise


def T(a, dt=None):
	return torch.tensor(a, device=DEV, dtype=dt or DT)


def screen(task):
	"""Batched daily water/salt/heat/burial balance. Lanes = configs x scenarios x sites."""
	t0 = time.perf_counter()
	C, I, S, D = task['C'], task['I'], task['S'], task['days']
	site, sp, cf, sc, wb = task['site'], task['species'], task['configs'], task['scen'], task['weather']
	f32 = torch.float32
	# species table gathered per (config, site)
	spi = torch.tensor(cf['sp'], device=DEV, dtype=torch.long)            # C x I  (-1 = not planted)
	planted = (spi >= 0)
	spc = spi.clamp(min=0)
	P = {k: T(v)[spc] for k, v in sp.items()}                              # C x I each
	n = T(cf['n'])                                                         # C x I seedlings per plot
	fence = T(cf['fence'])[:, None]; treated = T(cf['treated'])[:, None]   # C x 1
	# site table (I)
	st = {k: T(v)[None, :] for k, v in site.items()}
	# scenarios: weather index start, soil multipliers, stress, forecast overlay
	j0 = torch.tensor(sc['j0'], device=DEV, dtype=torch.long)              # S
	gm = T(sc['gwec_mul'])[:, None, None]; dm = T(sc['gwd_mul'])[:, None, None]
	stype = torch.tensor(sc['stress_type'], device=DEV, dtype=torch.long); sday = torch.tensor(sc['stress_day'], device=DEV, dtype=torch.long); smag = T(sc['stress_mag'])
	isfc = torch.tensor(sc['forecast'], device=DEV, dtype=torch.bool)
	W = {k: torch.tensor(wb[k], device=DEV, dtype=f32) for k in ('tmax', 'et0', 'rain', 'dp')}
	FC = {k: torch.tensor(task['forecast'][k], device=DEV, dtype=f32) for k in ('tmax', 'et0', 'rain', 'dp')} if task.get('forecast') else None
	nfc = len(task['forecast']['tmax']) if FC else 0
	# broadcast shapes: S x C x I
	sh = (S, C, I)
	def B(x): return x[None, :, :].expand(sh) if x.dim() == 2 else x
	kc, salT, heatT, burT, binder = B(P['kc']), B(P['salTol']), B(P['heatTol']), B(P['burialTol']), B(P['binder'])
	hMax, maxC, gY, drought, deepR = B(P['hMax']), B(P['maxCanopy']), B(P['growthYears']), B(P['drought']), B(P['deepRoot'])
	rRate, rMax, estD, rainfed = B(P['rootRate']), B(P['rootMax']), B(P['estDays']), B(P['rainfed'])
	nn = B(n); plantedB = B(planted.to(DT))
	gwd = (st['gwd'] * dm).expand(sh).to(DT); gwec = (st['gwec'] * gm).expand(sh).to(DT)
	theta, perc, ec0, drift, irrig, gwA = st['theta'].expand(sh), st['perc'].expand(sh), st['ec0'].expand(sh), st['drift'].expand(sh), st['irrigable'].expand(sh), st['gwAvail'].expand(sh)
	share = (2500.0 / nn.clamp(min=1))
	alive = torch.ones(sh, device=DEV, dtype=DT); h = torch.ones(sh, device=DEV, dtype=DT)
	canopy = (maxC * 0.03).to(DT); bur = torch.zeros(sh, device=DEV, dtype=DT)
	tr = treated.expand(C, I)[None].expand(sh)
	ec = (ec0 * (1 - 0.55 * tr) + 0.4).to(DT)
	Az0 = torch.minimum(share, 1.5 + 0.5 * canopy)
	capS = Az0 * 0.3 * theta * (1 + 0.4 * tr) * 1000
	ms = capS * 0.6
	water = torch.zeros(sh, device=DEV, dtype=f32)
	for d in range(D):
		idx = (j0 + d).clamp(max=W['tmax'].shape[0] - 1)
		tmax, et0, rain, dp = W['tmax'][idx], W['et0'][idx], W['rain'][idx], W['dp'][idx]
		if FC is not None and d < nfc:
			tmax = torch.where(isfc, FC['tmax'][d], tmax); et0 = torch.where(isfc, FC['et0'][d], et0); rain = torch.where(isfc, FC['rain'][d], rain); dp = torch.where(isfc, FC['dp'][d], dp)
		on = (d >= sday) & (d < sday + 5)
		dp = dp + torch.where(on & (stype == 1), 60 * smag, torch.zeros_like(dp)); et0 = et0 * torch.where(on & (stype == 1), torch.full_like(et0, 1.5), torch.ones_like(et0))
		tmax = tmax + torch.where(on & (stype == 2), 4 * smag, torch.zeros_like(tmax)); et0 = et0 * torch.where(on & (stype == 2), torch.full_like(et0, 1.25), torch.ones_like(et0))
		rain = torch.where((d == sday) & (stype == 4), 45 * smag, rain)
		outage = torch.where(on & (stype == 3), torch.full_like(rain, 0.3), torch.ones_like(rain))
		tmax, et0, rain, dp, outage = [x.to(DT)[:, None, None] for x in (tmax, et0, rain, dp, outage)]
		young = (d < estD).to(DT)
		demand = et0 * kc * (1.5 + 0.6 * canopy)
		Az = torch.minimum(share, 1.5 + 0.5 * canopy)
		capS = Az * 0.3 * theta * (1 + 0.4 * tr) * 1000
		tank = (1 - irrig) * (d < 730) * young
		dose = (irrig * torch.where(rainfed > 0, young, torch.ones_like(young)) * demand + tank * torch.clamp(demand, max=40.0)) * outage
		ms = torch.minimum(ms + rain * Az + dose, capS * 1.05)
		evap = torch.minimum(ms, et0 * Az * 0.3 * (ms / capS.clamp(min=1)) * (1 - 0.35 * perc))
		ms = ms - evap
		root = torch.clamp(0.3 + rRate * (d / 365.0), max=rMax)
		reach = torch.clamp((root - 0.3 * gwd) / (0.7 * gwd).clamp(min=0.5), 0, 1)
		gw = deepR * reach * gwA * demand
		irrShare = (dose > 0).to(DT)
		ec = ec + ((ec0 * (1 - 0.55 * tr) + 0.3 + 0.8 * irrShare) - ec) * 0.03
		ecEff = ec + gwec * 0.35 * reach * deepR
		osm = torch.clamp(1 - torch.clamp(ecEff - 0.5 * salT, min=0) / (1.5 * salT), 0.15, 1)
		need = torch.clamp(demand - gw, min=0)
		fromS = torch.minimum(ms, need * torch.clamp(ms / (0.45 * capS).clamp(min=1), max=1) * osm)
		ms = ms - fromS
		ws = torch.clamp(1 - (fromS + gw) / demand.clamp(min=0.05), 0, 1)
		dSalt = 0.006 * torch.clamp(ecEff - salT, min=0) * (0.8 + 0.4 * young)
		dHeat = 0.004 * torch.clamp(tmax - heatT, min=0) * (1 + 0.5 * young)
		bur = bur * 0.995 + drift * (dp / 30) * 0.004 * (1 - 0.6 * fence[None])
		height = torch.clamp(hMax * torch.sqrt(torch.clamp(canopy / maxC, 0.01, 1)), min=0.25)
		dBur = 0.02 * torch.clamp(bur / height - burT, min=0)
		dW = 0.03 * ws * ws * (1 - drought) * (1 + 0.5 * young)
		h = torch.clamp(h - dSalt - dHeat - dBur - dW + 0.01 * (1 - ws), 0, 1)
		alive = alive * (1 - torch.clamp((0.5 - h) * 0.04, 0, 0.02))
		canopy = torch.minimum(maxC, canopy + maxC / (gY * 365) * h * (1 - ws))
		water += (dose * nn * alive).to(f32)
	alive = alive.to(f32) * plantedB.to(f32); nf = nn.to(f32) * plantedB.to(f32)
	cover = torch.clamp(alive * nf * canopy.to(f32) / 2500, 0, 1)
	stab = torch.clamp(binder.to(f32) * cover * 4, 0, 1) * drift.to(f32)
	npl = plantedB.to(f32).sum(2).clamp(min=1)                              # S x C
	survS = alive.sum(2) / npl                                              # S x C
	surv = survS.mean(0)                                                    # C
	p10 = torch.quantile(survS, 0.1, dim=0)
	wat = (water.sum(2) / 1000 / I).mean(0)                                 # m3 per site over horizon
	cov = (cover.sum(2) / I).mean(0); stb = (stab.sum(2) / torch.clamp(drift.to(f32).sum(2), min=1e-3)).mean(0)
	plantCost = torch.tensor(cf['cost'], device=DEV, dtype=f32).sum(1) / I     # C
	costEq = plantCost / 3 + wat + T(cf['fence'], f32) * 400 + T(cf['treated'], f32) * 1000
	wue = torch.clamp(1500.0 / costEq.clamp(min=1500.0), 0, 1)
	score = 100 * surv * wue * (0.3 + 0.7 * torch.clamp(2 * cov, 0, 1)) * (0.4 + 1.6 * stb)
	if cf.get('cal') is not None: score = score * torch.tensor(cf['cal'], device=DEV, dtype=f32)   # exact-engine calibration per mix x layout on this zone
	if DEV.type == 'cuda': torch.cuda.synchronize()
	ms_ = (time.perf_counter() - t0) * 1000
	out = lambda x: [round(float(v), 5) for v in x.tolist()]
	return {'scores': out(score), 'surv': out(surv), 'water_m3_site': out(wat), 'cover': out(cov), 'stab': out(stb), 'p10': out(p10), 'ms': round(ms_, 1), 'lanes': S * C * I, 'days': D, 'scenarios': S, 'configs': C}


def main():
	if not TOKEN: print('TR_TOKEN is not set.'); sys.exit(1)
	print('Rimth testrimth GPU worker', VERSION, '| device:', NAME, '| dtype:', str(DT).replace('torch.', ''), '| RAM only, no files written')
	idle = 0
	while True:
		try:
			task = req('GET', '/api/gpu/claim?wait=25', timeout=40)
			if not task: idle += 1; continue
			print('task', task['task'], '| configs', task['C'], 'x scenarios', task['S'], 'x plots', task['I'], 'x days', task['days'])
			r = screen(task)
			s2 = task.get('stage2')
			if s2:
				C = task['C']; top = int(s2['top'])
				ordr = sorted(range(C), key=lambda k: (-r['scores'][k], k)); mix = task['configs'].get('mix') or list(range(C)); idx = []; seen = set()
				for k in ordr:
					if len(idx) < top and mix[k] not in seen: seen.add(mix[k]); idx.append(k)
				for k in ordr:
					if len(idx) < top and k not in idx: idx.append(k)
				sub = dict(task, C=len(idx), S=int(s2['S']), days=int(s2['days']), scen=s2['scen'], forecast=None,
					configs={k: [v[i] for i in idx] for k, v in task['configs'].items() if k != 'mix'})
				print('stage 2 | top', len(idx), 'x scenarios', sub['S'], 'x plots', sub['I'], 'x days', sub['days'])
				r2 = screen(sub)
				r['s2'] = {'idx': idx, 'scores': r2['scores'], 'surv': r2['surv'], 'p10': r2['p10'], 'ms': r2['ms'], 'lanes': r2['lanes'], 'scenarios': r2['scenarios'], 'days': r2['days']}
			r.update({'task': task['task'], 'device': NAME, 'dtype': str(DT).replace('torch.', ''), 'cuda': DEV.type == 'cuda', 'version': VERSION})
			ack = req('POST', '/api/gpu/result', r, timeout=30)
			t2 = r.get('s2', {}).get('ms', 0)
			print('done | stage 1 %.0f ms + stage 2 %.0f ms = %.0f ms on %s | lanes %d | server: %s' % (r['ms'], t2, r['ms'] + t2, NAME, r['lanes'] + r.get('s2', {}).get('lanes', 0), (ack or {}).get('status')))
			if DEV.type == 'cuda': torch.cuda.empty_cache()
		except KeyboardInterrupt:
			print('stopped'); return
		except urllib.error.HTTPError as e:
			print('server said', e.code); time.sleep(5 if e.code != 403 else 30)
		except Exception as e:
			print('error:', str(e)[:200]); time.sleep(5)


if __name__ == '__main__':
	main()
