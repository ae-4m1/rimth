"""Rimth /testrimth GPU screening worker (Liwa - Mzaira'a only).
Runs fully in RAM: streamed into python via stdin, no files are written (python -B, no cache, no logs on disk).
Pulls one task at a time from kfntest.com/testrimth. Stage 1: every species/row/density/amendment configuration
across historical + live-forecast scenarios (2 years). Stage 2: the top 16 of stage 1 across 1000 full 5-year
scenarios. Both are batched FP16 tensor programs that return ranking scores only. Mode canopy (version 4): existing-tree detection
on the satellite tiles of a study area, a port of the server's detector; the server filters and caches the result. The server re-verifies the top candidates with the exact Liwa engine and
the gen 8093 NEAT champion; nothing computed here is shown to users as a final number.
Stop with Ctrl+C."""
import json, os, sys, time, socket, urllib.request, urllib.error, urllib.parse
from datetime import datetime


def log(*a):
	# every console line starts with the local date and time; nothing is written to disk
	print('[%s]' % datetime.now().strftime('%Y-%m-%d %H:%M:%S'), *a, flush=True)

BASE = os.environ.get('TR_BASE', 'https://kfntest.com/testrimth')
TOKEN = os.environ.get('TR_TOKEN', '')
ALLOW_CPU = os.environ.get('TR_ALLOW_CPU') == '1'
VERSION = 'tr-gpu-4'

try:
	import torch
except Exception as e:
	log('PyTorch is required (pip install torch with CUDA).', e); sys.exit(1)

if torch.cuda.is_available():
	DEV = torch.device('cuda'); DT = torch.float16; NAME = torch.cuda.get_device_name(0)
elif ALLOW_CPU:
	DEV = torch.device('cpu'); DT = torch.float32; NAME = 'CPU test (' + socket.gethostname()[:20] + ')'
else:
	log('No CUDA device visible to PyTorch. Exiting.'); sys.exit(1)
torch.set_grad_enabled(False)
SEEN = {'ip': None}   # this worker's public address as reported by the server on each claim reply


def local_ip():
	# address of the network interface used to reach the server (a UDP connect sends no packets)
	try:
		s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect((urllib.parse.urlparse(BASE).hostname or '8.8.8.8', 443)); a = s.getsockname()[0]; s.close(); return a
	except Exception:
		return 'unknown'


def server_ip():
	try:
		return socket.gethostbyname(urllib.parse.urlparse(BASE).hostname)
	except Exception:
		return 'unknown'


def req(method, path, body=None, timeout=40):
	data = json.dumps(body).encode() if body is not None else None
	r = urllib.request.Request(BASE + path, data=data, method=method, headers={'X-TR-Token': TOKEN, 'X-Device': NAME[:60], 'X-Worker': VERSION, 'X-Caps': CAPS, 'Content-Type': 'application/json'})
	try:
		with urllib.request.urlopen(r, timeout=timeout) as x:
			if x.headers.get('X-TR-Client-IP'): SEEN['ip'] = x.headers.get('X-TR-Client-IP')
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


# -- Existing trees (mode "canopy"): a PyTorch port of trees/detect.js, batched over 512 x 512 blocks --
# The worker downloads the same Esri tiles itself (so no imagery passes through the server), decodes them, runs the same detector
# and returns crowns in block pixels; the server applies the same road and building filter and caches the blocks.
import math, concurrent.futures

def _jpeg_decoder():
	try:
		import torchvision.io  # noqa: F401
		return 'torchvision'
	except Exception: pass
	try:
		import PIL.Image  # noqa: F401
		return 'pil'
	except Exception: return None
JPEG = _jpeg_decoder()
CAPS = 'canopy' if JPEG else ''

_TILE_IDX = {}
def _tile_samples(H, W, Q=64):
	# sample pixels of each 64 x 64 background tile: a window half a tile wider on each side, every 3rd row and column (as in detect.js)
	k = (H, W)
	if k in _TILE_IDX: return _TILE_IDX[k]
	qw, qh = -(-W // Q), -(-H // Q); pix = []; tid = []
	for y in range(qh):
		for x in range(qw):
			for j in range(max(0, y * Q - Q // 2), min(H, (y + 1) * Q + Q // 2), 3):
				for i in range(max(0, x * Q - Q // 2), min(W, (x + 1) * Q + Q // 2), 3):
					pix.append(j * W + i); tid.append(y * qw + x)
	r = (torch.tensor(pix, dtype=torch.long, device=DEV), torch.tensor(tid, dtype=torch.long, device=DEV), qw, qh)
	_TILE_IDX[k] = r; return r

def _pct(hist, p):
	# first brightness v whose cumulative count reaches p of the total (150 when the histogram is empty), as pct() in detect.js
	t = hist.sum(-1, keepdim=True); cum = hist.cumsum(-1)
	v = (cum.double() >= t.double() * p).int().argmax(-1)
	return torch.where(t.squeeze(-1) == 0, torch.full_like(v, 150), v)

def _integral(a):
	# (H+1) x (W+1) integral image, int64, zero first row and column
	n, H, W = a.shape; I = torch.zeros((n, H + 1, W + 1), dtype=torch.long, device=DEV)
	I[:, 1:, 1:] = a.long().cumsum(1).cumsum(2); return I.view(n, -1)

def _box2(A, b, x, y, r, H, W):
	# mean of the source image over the square of half-size r around (x, y), clipped to the block; A from _integral
	a0 = (x - r).clamp(min=0); b0 = (x + r + 1).clamp(max=W); c0 = (y - r).clamp(min=0); d0 = (y + r + 1).clamp(max=H); W1 = W + 1
	s = A[b, d0 * W1 + b0] - A[b, c0 * W1 + b0] - A[b, d0 * W1 + a0] + A[b, c0 * W1 + a0]
	return s.double() / ((b0 - a0) * (d0 - c0)).double()

def _chamfer(M):
	# two-pass chamfer distance (1, sqrt 2) to the mask edge, same border rules as detect.js; rows run in sequence, each row as a min-scan
	n, H, W = M.shape; f64 = torch.float64; S2 = math.sqrt(2.0); INF = 1e3
	DT = torch.zeros((n, H, W), dtype=torch.float32, device=DEV)
	xs = torch.arange(W, dtype=f64, device=DEV)
	DT[:, 0] = torch.where(M[:, 0], INF, 0.0).float()
	for y in range(1, H):
		m = M[:, y]; up = DT[:, y - 1].double()
		U = up + 1; U[:, 1:] = torch.minimum(U[:, 1:], up[:, :-1] + S2); U[:, :-1] = torch.minimum(U[:, :-1], up[:, 1:] + S2)
		U = U.float().double()
		V = torch.where(m, U, torch.zeros_like(U)); V[:, 0] = torch.where(m[:, 0], INF, 0.0)
		D = (V[:, :W - 1] - xs[:W - 1]).cummin(1).values + xs[:W - 1]
		row = torch.empty((n, W), dtype=f64, device=DEV); row[:, :W - 1] = D; row[:, W - 1] = torch.where(m[:, W - 1], INF, 0.0)
		DT[:, y] = row.float()
	for y in range(H - 2, -1, -1):
		m = M[:, y]; cur = DT[:, y].double(); dn = DT[:, y + 1].double()
		Vb = torch.minimum(cur, dn + 1); Vb[:, :-1] = torch.minimum(Vb[:, :-1], dn[:, 1:] + S2); Vb[:, 1:] = torch.minimum(Vb[:, 1:], dn[:, :-1] + S2)
		Vb = Vb.float().double(); Vb = torch.where(m, Vb, cur); Vb[:, W - 1] = cur[:, W - 1]
		# right-to-left: D'[x] = min over k >= x of Vb[k] + (k - x), for x = W-1 .. 1; x = 0 keeps its value
		R = ((Vb.flip(1) - xs).cummin(1).values + (W - 1)).flip(1) - xs
		out = cur.clone(); out[:, 1:W - 1] = torch.where(m[:, 1:W - 1], torch.minimum(Vb[:, 1:W - 1], R[:, 1:W - 1]), cur[:, 1:W - 1])
		DT[:, y] = out.float()
	return DT

def _components(M):
	# 4-connected components: label = smallest flat pixel index of the component. Hooking (each label's root takes the smallest
	# neighbouring label) plus pointer jumping, so long winding groves converge in a few rounds
	n, H, W = M.shape; BIG = H * W; idx = torch.arange(H * W, device=DEV).view(1, H, W).expand(n, H, W)
	f = torch.where(M, idx, torch.full_like(idx, BIG)).reshape(n, -1).clone(); Mf = M.reshape(n, -1)
	while True:
		lab = f.view(n, H, W); p = torch.nn.functional.pad(lab, (1, 1, 1, 1), value=BIG)
		nb = torch.minimum(torch.minimum(p[:, 1:-1, :-2], p[:, 1:-1, 2:]), torch.minimum(p[:, :-2, 1:-1], p[:, 2:, 1:-1])).reshape(n, -1)
		m = torch.where(Mf, torch.minimum(f, nb), f)
		if torch.equal(m, f): return f.view(n, H, W)
		g = f.clamp(max=BIG - 1)
		f = f.scatter_reduce(1, g, torch.where(Mf, m, torch.full_like(m, BIG)), 'amin')   # hook: the root of each label takes the smallest neighbour label
		f = torch.minimum(f, m)
		while True:   # pointer jumping until every pixel points at its root
			nf = torch.where(f < BIG, torch.gather(f, 1, f.clamp(max=BIG - 1)), f)
			if torch.equal(nf, f): break
			f = nf

def detect_blocks(rgb, mpps, P):
	"""rgb: n x H x W x 3 uint8 on DEV; mpps: metres per pixel of each block. Returns per block a list of [x, y, r_px, big, gb]."""
	n, H, W, _ = rgb.shape; f64 = torch.float64
	R = rgb[..., 0].long(); G = rgb[..., 1].long(); Bl = rgb[..., 2].long()
	L = (R + G + Bl) // 3
	# brightness of open ground over the block (every 7th pixel that is not green), then per 64 px tile the 70th percentile
	Lf = L.view(n, -1); sel = torch.arange(0, H * W, 7, device=DEV)
	ok = (R.view(n, -1)[:, sel] >= G.view(n, -1)[:, sel] - 4).long()
	hall = torch.zeros((n, 256), dtype=torch.long, device=DEV).scatter_add_(1, Lf[:, sel], ok)
	med = _pct(hall, 0.5).double()
	pix, tid, qw, qh = _tile_samples(H, W)
	ht = torch.zeros((n, qw * qh * 256), dtype=torch.long, device=DEV).scatter_add_(1, tid[None] * 256 + Lf[:, pix], torch.ones((n, pix.numel()), dtype=torch.long, device=DEV))
	bg = torch.minimum(torch.full((n, qw * qh), 200.0, dtype=f64, device=DEV), torch.maximum(_pct(ht.view(n, qw * qh, 256), 0.7).double(), 0.8 * med[:, None]))
	bg = bg.float().double().view(n, qh, qw)
	bgp = bg.repeat_interleave(64, 1)[:, :H].repeat_interleave(64, 2)[:, :, :W]
	Ld = L.double()
	M = (Ld < P['DARK'] * bgp) & ((G - R).double() > P['GREEN'] * Ld) & ((G - Bl).double() > P['GB_MASK'] * Ld)
	DT = _chamfer(M)
	lab = _components(M)
	# component area and bounding box
	off = (torch.arange(n, device=DEV) * (H * W)).view(n, 1, 1)
	gl = (lab + off)[M]; ys = torch.arange(H, device=DEV).view(1, H, 1).expand(n, H, W)[M]; xs = torch.arange(W, device=DEV).view(1, 1, W).expand(n, H, W)[M]
	area = torch.bincount(gl, minlength=n * H * W)
	x0 = torch.full((n * H * W,), W, dtype=torch.long, device=DEV).scatter_reduce(0, gl, xs, 'amin'); x1 = torch.zeros(n * H * W, dtype=torch.long, device=DEV).scatter_reduce(0, gl, xs, 'amax')
	y0 = torch.full((n * H * W,), H, dtype=torch.long, device=DEV).scatter_reduce(0, gl, ys, 'amin'); y1 = torch.zeros(n * H * W, dtype=torch.long, device=DEV).scatter_reduce(0, gl, ys, 'amax')
	boxa = (x1 - x0 + 1) * (y1 - y0 + 1)
	# integral images: brightness, green-red, green-blue, squared brightness, bright neutral (roof) pixels
	I = _integral(L); Ig = _integral(G - R); Ib = _integral(G - Bl); I2 = _integral(L * L); RF = _integral((L > P['ROOF_L']) & (R - Bl < 36))
	mpp = torch.tensor(mpps, dtype=f64, device=DEV)
	minR = P['MIN_R_M'] / mpp; maxR = P['MAX_R_M'] / mpp; bigR = P['BIG_R_M'] / mpp; bigPx = P['BIG_M2'] / (mpp * mpp); minA = math.pi * minR * minR
	# candidate pixels: inside the block border, distance >= 1.4 px, component at least one minimum crown
	inner = torch.zeros((n, H, W), dtype=torch.bool, device=DEV); inner[:, 1:H - 1, 1:W - 1] = True
	Aall = torch.zeros((n, H, W), dtype=torch.long, device=DEV); Aall[M] = area[gl]
	cand = inner & M & (DT.double() >= 1.4) & (Aall.double() >= minA.view(n, 1, 1))
	del Aall, inner, R, G, Bl, Ld, bgp
	out = []
	for k0 in range(0, n, SUB):   # the per-pixel crown tests and the separation run a few blocks at a time (memory)
		out += _crowns(cand[k0:k0 + SUB], k0, DT, lab, area, boxa, (I, Ig, Ib, I2, RF), bg, mpp, mpps, P, H, W)
	return out

SUB = 4
def _crowns(cs, k0, DT, lab, area, boxa, IMG, bg, mpp, mpps, P, H, W):
	I, Ig, Ib, I2, RF = IMG; f64 = torch.float64; ns = cs.shape[0]
	minR = P['MIN_R_M'] / mpp; maxR = P['MAX_R_M'] / mpp; bigR = P['BIG_R_M'] / mpp; bigPx = P['BIG_M2'] / (mpp * mpp); minA = math.pi * minR * minR
	b, y, x = cs.nonzero(as_tuple=True); b = b + k0
	A = area[lab[b, y, x] + b * H * W].double()
	d = DT[b, y, x].double(); comp = lab[b, y, x]; BA = boxa[comp + b * H * W].double()
	l1 = _box2(I, b, x, y, 1, H, W)
	gb = _box2(Ib, b, x, y, 1, H, W) / l1.clamp(min=1)
	keep = gb >= P['GB_CORE']
	cl = _box2(I, b, x, y, 22, H, W)
	keep &= ~((cl < 100) & (_box2(Ig, b, x, y, 22, H, W) < 0.28 * cl))
	D2 = DT.double()
	peak = torch.ones_like(keep)
	for dy, dx in ((0, -1), (0, 1), (-1, 0), (1, 0), (-1, -1), (-1, 1), (1, -1), (1, 1)):
		peak &= ~(d < D2[b, y + dy, x + dx])
	rr = torch.floor(d + 3 + 0.5).long(); rd = torch.floor(d + 0.5).long(); a = ((2 * rr + 1) ** 2).double(); q = (2 * rd + 1).double()
	ring = (_box2(I, b, x, y, rr, H, W) * a - _box2(I, b, x, y, rd, H, W) * q * q) / (a - q * q) > 1.22 * l1
	roof = _box2(RF, b, x, y, torch.floor(P['ROOF_M'] / mpp[b] + d + 0.5).long(), H, W) <= 0.05
	solo = peak & ring & roof
	g1 = _box2(Ig, b, x, y, 1, H, W) / l1.clamp(min=1)
	big = A > bigPx[b]
	mR, MR, bR = minR[b], maxR[b], bigR[b]
	# merged crowns (large components)
	cA = keep & big & solo & (d < 0.9 * bR) & (l1 < 66) & (g1 > 0.25)
	l3 = _box2(I, b, x, y, 3, H, W); g3 = _box2(Ig, b, x, y, 3, H, W) / l3.clamp(min=1)
	m6 = _box2(I, b, x, y, 6, H, W); sd = torch.sqrt((_box2(I2, b, x, y, 6, H, W) - m6 * m6).clamp(min=0))
	cB = keep & big & ~cA & ~((d < mR) | (((x + y) & 1) == 1)) & ~((g3 < P['BIG_GREEN']) | (l3 > 64)) & ~((l3 > 45) & (sd < 0.12 * m6))
	# separate crowns (small components)
	bgv = bg[b, y >> 6, x >> 6]
	pre = keep & ~big & solo & ~((l1 > P['CORE_DROP'] * bgv) | (g1 < 0.12)) & ~((A < 0.28 * BA) & (d < mR))
	ridx = y * W + x; gcomp = comp + b * H * W
	first = torch.full((lab.shape[0] * H * W,), H * W, dtype=torch.long, device=DEV).scatter_reduce(0, gcomp[pre], ridx[pre], 'amin')
	cC = pre & ((d >= mR) | ((A <= 6 * minA[b]) & (ridx == first[gcomp])))
	eq = torch.sqrt(A / math.pi)
	rC = torch.minimum(torch.where(d < mR, torch.minimum(eq, 1.5 * mR), torch.maximum(d, torch.minimum(eq, 1.4 * d))), MR)
	r = torch.where(cA, torch.maximum(d, mR), torch.where(cB, torch.minimum(d, bR), rC))
	s = torch.where(cA, 2 * bR + d, torch.where(cB, torch.minimum(d, bR) + l1 / 300, d + (120 - l1) / 400))
	isbig = cB
	sel = cA | cB | cC
	b, y, x, r, s, isbig, gb, ridx = b[sel], y[sel], x[sel], r[sel], s[sel], isbig[sel], gb[sel], ridx[sel]
	out = []
	for k in range(k0, k0 + ns):
		w = (b == k).nonzero(as_tuple=True)[0]
		if w.numel() == 0: out.append([]); continue
		# raster order first, then a stable sort by score (as Array.sort in detect.js)
		w = w[torch.argsort(ridx[w], stable=True)]; w = w[torch.argsort(-s[w], stable=True)]
		X, Y, Rr, Bg = x[w].double(), y[w].double(), r[w], isbig[w]
		keepk = _greedy(X, Y, Rr, Bg, 2.6 / mpps[k], max(4.0, P['MAX_R_M'] / mpps[k]))
		w = w[keepk]
		out.append([[int(x[i]), int(y[i]), round(float(r[i]), 3), int(bool(isbig[i])), round(float(gb[i]), 4)] for i in w.tolist()])
	return out

def _greedy(X, Y, Rr, Bg, m0, cell):
	# exact result of the sequential rule in detect.js (in score order, a crown is kept unless an already kept crown is closer than
	# max(2.6 m, 0.8 or 0.95 x the sum of radii)), computed in parallel: a crown is decided once every earlier conflicting crown is
	# decided. Conflicts are only looked for in the 5 x 5 grid cells around a crown (cell >= the largest radius), as detect.js does.
	K = X.numel(); keep = torch.zeros(K, dtype=torch.bool, device=DEV)
	if K == 0: return keep
	gx = torch.floor(X / cell).long(); gy = torch.floor(Y / cell).long(); key = gx * 4096 + gy
	sk, si = torch.sort(key); ar = torch.arange(K, device=DEV); PI = []; PJ = []
	for a in range(-2, 3):
		for b in range(-2, 3):
			nk = (gx + a) * 4096 + (gy + b)
			lo = torch.searchsorted(sk, nk, right=False); hi = torch.searchsorted(sk, nk, right=True); cnt = hi - lo
			tot = int(cnt.sum())
			if tot == 0: continue
			c = torch.repeat_interleave(ar, cnt)                                         # the later crown
			start = torch.repeat_interleave(lo - (torch.cumsum(cnt, 0) - cnt), cnt)
			q = si[torch.arange(tot, device=DEV) + start]                               # a crown in the neighbouring cell
			ok = q < c
			c, q = c[ok], q[ok]
			f = torch.where(Bg[c], 0.95, 0.8).double()
			m = torch.maximum(torch.full_like(f, m0), f * (Rr[q] + Rr[c]))
			hit = (X[q] - X[c]) ** 2 + (Y[q] - Y[c]) ** 2 < m * m
			PI.append(q[hit]); PJ.append(c[hit])
	I = torch.cat(PI) if PI else torch.zeros(0, dtype=torch.long, device=DEV); J = torch.cat(PJ) if PJ else torch.zeros(0, dtype=torch.long, device=DEV)
	state = torch.zeros(K, dtype=torch.int8, device=DEV)   # 0 open, 1 kept, 2 dropped
	z = torch.zeros(K, dtype=torch.int8, device=DEV)
	while True:
		op = state == 0
		if not bool(op.any()): break
		hit = z.scatter_reduce(0, J, (state[I] == 1).to(torch.int8), 'amax', include_self=True) > 0
		wait = z.scatter_reduce(0, J, (state[I] == 0).to(torch.int8), 'amax', include_self=True) > 0
		state = torch.where(op & hit, torch.full_like(state, 2), state)
		state = torch.where(op & ~hit & ~wait, torch.full_like(state, 1), state)
	return state == 1

def fetch_tiles(keys, url, threads=24):
	"""keys: list of (x, y) tile numbers. Returns {(x, y): jpeg bytes or None}; two tries per tile, as the server does."""
	def one(k):
		for _ in range(2):
			try:
				with urllib.request.urlopen(url.format(x=k[0], y=k[1]), timeout=15) as r:
					if r.status == 200: return k, r.read()
			except Exception: pass
		return k, None
	with concurrent.futures.ThreadPoolExecutor(threads) as ex: return dict(ex.map(one, keys))

def decode_tiles(bufs):
	"""JPEG bytes -> list of 256 x 256 x 3 uint8 tensors on DEV (torchvision, on the GPU when it can; PIL otherwise)."""
	if not bufs: return []
	if JPEG == 'torchvision':
		import torchvision.io as tio
		data = [torch.frombuffer(bytearray(b), dtype=torch.uint8) for b in bufs]
		if DEV.type == 'cuda':
			try: imgs = tio.decode_jpeg(data, mode=tio.ImageReadMode.RGB, device=DEV)
			except Exception: imgs = [tio.decode_jpeg(t, mode=tio.ImageReadMode.RGB).to(DEV) for t in data]
		else: imgs = [tio.decode_jpeg(t, mode=tio.ImageReadMode.RGB) for t in data]
		return [im.permute(1, 2, 0) for im in imgs]
	import io
	from PIL import Image
	out = []
	for b in bufs:
		im = Image.open(io.BytesIO(b)).convert('RGB'); out.append(torch.frombuffer(bytearray(im.tobytes()), dtype=torch.uint8).view(im.height, im.width, 3).to(DEV))
	return out

def canopy(task, chunk=None):
	"""task: {'blocks': [[bx, by, mpp], ...], 'B': 2, 'url': tile url with {x} {y}, 'P': detector constants}. Returns per block {'b', 'miss', 't'}."""
	chunk = chunk or (16 if DEV.type == 'cuda' else 8)   # about 1 GB per 16 blocks at the peak
	t0 = time.perf_counter(); Bn = task['B']; S = 256 * Bn; blocks = task['blocks']
	keys = [(bx * Bn + i, by * Bn + j) for bx, by, _ in blocks for i in range(Bn) for j in range(Bn)]
	raw = fetch_tiles(keys, task['url']); t1 = time.perf_counter()
	res = []; tdec = 0; tdet = 0
	for c0 in range(0, len(blocks), chunk):
		part = blocks[c0:c0 + chunk]; a = time.perf_counter()
		px = torch.full((len(part), S, S, 3), 255, dtype=torch.uint8, device=DEV); miss = []
		order = [(k, bi, i, j) for bi, (bx, by, _) in enumerate(part) for i in range(Bn) for j in range(Bn) for k in [(bx * Bn + i, by * Bn + j)]]
		have = [o for o in order if raw.get(o[0])]
		ims = decode_tiles([raw[o[0]] for o in have])
		for (k, bi, i, j), im in zip(have, ims): px[bi, j * 256:(j + 1) * 256, i * 256:(i + 1) * 256] = im
		miss = [sum(1 for o in order if o[1] == bi and not raw.get(o[0])) for bi in range(len(part))]
		if DEV.type == 'cuda': torch.cuda.synchronize()
		tdec += time.perf_counter() - a; a = time.perf_counter()
		T = detect_blocks(px, [m for _, _, m in part], task['P'])
		if DEV.type == 'cuda': torch.cuda.synchronize()
		tdet += time.perf_counter() - a
		for bi, (bx, by, _) in enumerate(part): res.append({'b': [bx, by], 'miss': miss[bi], 't': T[bi]})
	return {'blocks': res, 'ms': round((time.perf_counter() - t0) * 1000, 1), 'fetch_ms': round((t1 - t0) * 1000, 1), 'decode_ms': round(tdec * 1000, 1), 'detect_ms': round(tdet * 1000, 1), 'tiles': len(keys), 'tiles_failed': sum(1 for k in keys if not raw.get(k))}


def main():
	if not TOKEN: log('TR_TOKEN is not set.'); sys.exit(1)
	SIP = server_ip()
	log('Rimth testrimth GPU worker', VERSION, '| device:', NAME, '| dtype:', str(DT).replace('torch.', ''), '| RAM only, no files written')
	log('existing-tree detection:', ('on (JPEG decoder: %s)' % JPEG) if JPEG else 'off (install torchvision or Pillow to enable it)')
	log('worker local IP:', local_ip(), '| server:', urllib.parse.urlparse(BASE).hostname, SIP)
	idle = 0; bad = 0; shown = False   # bad: consecutive gateway errors while polling for a task
	while True:
		try:
			try:
				task = req('GET', '/api/gpu/claim?wait=25', timeout=40)
			except urllib.error.HTTPError as e:
				if e.code not in (502, 503, 504): raise
				bad += 1
				if bad == 3 or (bad > 3 and bad % 20 == 0): log('server said', e.code, '(%d times in a row while polling; retrying every 3 s)' % bad)
				time.sleep(3); continue
			if bad >= 3: log('server reachable again after', bad, 'gateway errors')
			bad = 0
			if not shown and SEEN['ip']: shown = True; log('worker public IP (as seen by the server):', SEEN['ip'])
			if not task: idle += 1; continue
			if task.get('mode') == 'canopy':
				log('task', task['task'], '| existing trees | blocks', len(task['blocks']), '| from', task.get('client_ip') or 'unknown')
				r = canopy(task)
				r.update({'task': task['task'], 'mode': 'canopy', 'device': NAME, 'cuda': DEV.type == 'cuda', 'version': VERSION})
				ack = req('POST', '/api/gpu/result', r, timeout=60)
				log('done | task %s | existing trees | %d blocks, %d crowns | tiles %.0f ms + decode %.0f ms + detect %.0f ms = %.0f ms on %s | server: %s' % (task['task'], len(r['blocks']), sum(len(b['t']) for b in r['blocks']), r['fetch_ms'], r['decode_ms'], r['detect_ms'], r['ms'], NAME, (ack or {}).get('status')))
				if DEV.type == 'cuda': torch.cuda.empty_cache()
				continue
			log('task', task['task'], '| from', task.get('client_ip') or 'unknown', '| server', SIP, '| configs', task['C'], 'x scenarios', task['S'], 'x plots', task['I'], 'x days', task['days'])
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
				log('stage 2 | top', len(idx), 'x scenarios', sub['S'], 'x plots', sub['I'], 'x days', sub['days'])
				r2 = screen(sub)
				r['s2'] = {'idx': idx, 'scores': r2['scores'], 'surv': r2['surv'], 'p10': r2['p10'], 'ms': r2['ms'], 'lanes': r2['lanes'], 'scenarios': r2['scenarios'], 'days': r2['days']}
			r.update({'task': task['task'], 'device': NAME, 'dtype': str(DT).replace('torch.', ''), 'cuda': DEV.type == 'cuda', 'version': VERSION})
			ack = req('POST', '/api/gpu/result', r, timeout=30)
			t2 = r.get('s2', {}).get('ms', 0)
			log('done | task %s | stage 1 %.0f ms + stage 2 %.0f ms = %.0f ms on %s | lanes %d | server: %s' % (task['task'], r['ms'], t2, r['ms'] + t2, NAME, r['lanes'] + r.get('s2', {}).get('lanes', 0), (ack or {}).get('status')))
			if DEV.type == 'cuda': torch.cuda.empty_cache()
		except KeyboardInterrupt:
			log('stopped'); return
		except urllib.error.HTTPError as e:
			log('server said', e.code); time.sleep(5 if e.code != 403 else 30)
		except Exception as e:
			log('error:', str(e)[:200]); time.sleep(5)


if __name__ == '__main__':
	main()
