//! Reverb por convolución: lo que entra suena como si pasara por el sitio (o el altavoz) de una respuesta grabada o
//! calculada, que llega ya preparada. Sin retraso y con el gasto repartido: el principio de la respuesta va muestra a
//! muestra; hasta `FAR`, en trozos cortos de FFT; y el resto, en trozos largos, calculados poco a poco mientras suena
//! el anterior.

use super::filters::one_pole;
use super::Effect;
use std::f64::consts::TAU;

/// Muestras de cada trozo corto, que son también las que van una a una.
const NEAR: usize = 128;
/// Las de cada trozo largo, y dónde empiezan: con dos por delante, hay uno entero para calcularlos.
const BIG: usize = 2048;
const FAR: usize = 2 * BIG;
/// Trozos cortos que caben en uno largo: los turnos entre los que se reparte su cálculo.
const TURNS: usize = BIG / NEAR;
/// La respuesta más larga, en segundos.
const LONGEST: f64 = 12.0;
const MAX_PREDELAY: f64 = 0.25;
/// Lo que tarda en callar y en volver al cambiar de respuesta, en segundos.
const FADE: f64 = 0.01;

type Complex = (f32, f32);

struct Fourier {
    turns: Vec<Complex>,
}

impl Fourier {
    fn new(n: usize) -> Self {
        Fourier { turns: (0..n / 2).map(|k| (-TAU * k as f64 / n as f64).sin_cos()).map(|(s, c)| (c as f32, s as f32)).collect() }
    }

    /// FFT de base 2 en su sitio. La de vuelta no divide.
    fn run(&self, x: &mut [Complex], back: bool) {
        let n = x.len();
        let mut j = 0;
        for i in 1..n {
            let mut bit = n >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            if i < j {
                x.swap(i, j);
            }
        }
        let sign = if back { -1.0 } else { 1.0 };
        let mut size = 2;
        while size <= n {
            let (half, step) = (size / 2, n / size);
            for block in x.chunks_exact_mut(size) {
                let (a, b) = block.split_at_mut(half);
                for ((a, b), (c, s)) in a.iter_mut().zip(b).zip(self.turns.iter().step_by(step)) {
                    let s = s * sign;
                    let t = (b.0 * c - b.1 * s, b.0 * s + b.1 * c);
                    *b = (a.0 - t.0, a.1 - t.1);
                    *a = (a.0 + t.0, a.1 + t.1);
                }
            }
            size *= 2;
        }
    }
}

/// Los dos lados en una sola FFT: uno como parte real y el otro como imaginaria. Deja el espectro de cada uno.
fn split(z: &[Complex], left: &mut [Complex], right: &mut [Complex]) {
    let n = z.len();
    for k in 0..=n / 2 {
        let (a, b) = (z[k], z[(n - k) % n]);
        left[k] = ((a.0 + b.0) * 0.5, (a.1 - b.1) * 0.5);
        right[k] = ((a.1 + b.1) * 0.5, (b.0 - a.0) * 0.5);
    }
}

/// Lo contrario de `split`.
fn join(left: &[Complex], right: &[Complex], z: &mut [Complex]) {
    let n = z.len();
    for k in 0..=n / 2 {
        let (l, r) = (left[k], right[k]);
        z[k] = (l.0 - r.1, l.1 + r.0);
        if k > 0 && k < n / 2 {
            z[n - k] = (l.0 + r.1, r.0 - l.1);
        }
    }
}

fn accumulate(sum: &mut [Complex], a: &[Complex], b: &[Complex]) {
    for ((s, a), b) in sum.iter_mut().zip(a).zip(b) {
        s.0 += a.0 * b.0 - a.1 * b.1;
        s.1 += a.0 * b.1 + a.1 * b.0;
    }
}

/// Trozos de la respuesta del mismo tamaño, en frecuencia.
struct Level {
    size: usize,
    fourier: Fourier,
    /// Los trozos de la respuesta, seguidos, por lado.
    taps: [Vec<Complex>; 2],
    parts: usize,
    /// Los últimos trozos de lo que ha entrado, en círculo, y dónde va el más nuevo.
    line: [Vec<Complex>; 2],
    newest: usize,
    room: usize,
    /// Las dos últimas tandas de lo que ha entrado.
    input: [Vec<f32>; 2],
    sum: [Vec<Complex>; 2],
    work: Vec<Complex>,
    out: [Vec<f32>; 2],
}

impl Level {
    fn new(size: usize) -> Self {
        Level {
            size, fourier: Fourier::new(2 * size), taps: [Vec::new(), Vec::new()], parts: 0,
            line: [Vec::new(), Vec::new()], newest: 0, room: 0,
            input: [vec![0.0; 2 * size], vec![0.0; 2 * size]], sum: [vec![(0.0, 0.0); size + 1], vec![(0.0, 0.0); size + 1]],
            work: vec![(0.0, 0.0); 2 * size], out: [vec![0.0; size], vec![0.0; size]],
        }
    }

    fn bins(&self) -> usize {
        self.size + 1
    }

    /// Sitio para esos trozos de lo que entra. Si hay que hacerlo, se olvida lo que hubiera.
    fn reserve(&mut self, parts: usize) {
        if parts > self.room {
            self.room = parts;
            self.newest = 0;
            self.line = [0, 1].map(|_| vec![(0.0, 0.0); parts * (self.size + 1)]);
        }
    }

    /// Los trozos de la respuesta que hay en `ir`, desde `from`, en frecuencia, detrás de los que ya estén.
    fn transform(&mut self, ir: &[Vec<f32>; 2], from: usize, taps: &mut [Vec<Complex>; 2]) {
        let bins = self.bins();
        for (i, z) in self.work.iter_mut().enumerate() {
            let at = |side: &Vec<f32>| if i < self.size { side.get(from + i).copied().unwrap_or(0.0) } else { 0.0 };
            *z = (at(&ir[0]), at(&ir[1]));
        }
        self.fourier.run(&mut self.work, false);
        let start = taps[0].len();
        let [l, r] = taps;
        l.resize(start + bins, (0.0, 0.0));
        r.resize(start + bins, (0.0, 0.0));
        split(&self.work, &mut l[start..], &mut r[start..]);
    }

    /// Ha llegado otra tanda: la pasa a frecuencia y empieza a sumar.
    fn begin(&mut self) {
        let bins = self.bins();
        if self.room > 0 {
            self.newest = (self.newest + 1) % self.room;
            for (i, z) in self.work.iter_mut().enumerate() {
                *z = (self.input[0][i], self.input[1][i]);
            }
            self.fourier.run(&mut self.work, false);
            let [l, r] = &mut self.line;
            let at = self.newest * bins;
            split(&self.work, &mut l[at..at + bins], &mut r[at..at + bins]);
        }
        for (input, sum) in self.input.iter_mut().zip(&mut self.sum) {
            input.copy_within(self.size.., 0);
            sum.fill((0.0, 0.0));
        }
    }

    /// Suma los trozos de `from` a `to` de la respuesta.
    fn add(&mut self, from: usize, to: usize) {
        let bins = self.bins();
        for part in from..to.min(self.parts) {
            let at = (self.newest + self.room - part) % self.room * bins;
            for side in 0..2 {
                accumulate(&mut self.sum[side], &self.line[side][at..at + bins], &self.taps[side][part * bins..(part + 1) * bins]);
            }
        }
    }

    /// Vuelve de la frecuencia: la segunda mitad es lo que suena.
    fn finish(&mut self) {
        if self.parts == 0 {
            self.out.iter_mut().for_each(|o| o.fill(0.0));
            return;
        }
        join(&self.sum[0], &self.sum[1], &mut self.work);
        self.fourier.run(&mut self.work, true);
        let scale = 1.0 / (2 * self.size) as f32;
        let [l, r] = &mut self.out;
        for ((z, l), r) in self.work[self.size..].iter().zip(l).zip(r) {
            *l = z.0 * scale;
            *r = z.1 * scale;
        }
    }

    fn reset(&mut self) {
        self.input.iter_mut().chain(&mut self.out).for_each(|x| x.fill(0.0));
        self.line.iter_mut().chain(&mut self.sum).for_each(|x| x.fill((0.0, 0.0)));
    }
}

/// Una respuesta en frecuencia, lista para usarse.
struct Ready {
    head: [Vec<f32>; 2],
    near: [Vec<Complex>; 2],
    far: [Vec<Complex>; 2],
}

/// La que se está pasando a frecuencia, un trozo cada vez.
struct Loading {
    ir: [Vec<f32>; 2],
    ready: Ready,
    at: usize,
}

impl Loading {
    /// Otro trozo. Al acabar, `true`.
    fn step(&mut self, near: &mut Level, far: &mut Level) -> bool {
        let length = self.ir[0].len();
        if self.at >= length {
            return true;
        }
        if self.at < FAR {
            near.transform(&self.ir, self.at, &mut self.ready.near);
            self.at += NEAR;
        } else {
            far.transform(&self.ir, self.at, &mut self.ready.far);
            self.at += BIG;
        }
        self.at >= length
    }
}

pub struct Convolver {
    rate: f64,
    /// Los primeros `NEAR` valores de la respuesta, al revés, y lo último que ha entrado.
    head: [Vec<f32>; 2],
    recent: [Vec<f32>; 2],
    near: Level,
    far: Level,
    /// Cuántas muestras lleva la tanda corta, y por cuál de la larga va.
    fill: usize,
    turn: usize,
    /// Lo que está sonando de los trozos largos.
    playing: [Vec<f32>; 2],
    incoming: Vec<f32>,
    loading: Option<Loading>,
    ready: Option<Ready>,
    /// Al cambiar de respuesta calla, espera a que no quede nada de la anterior y vuelve.
    gain: f32,
    fade: f32,
    waits: usize,
    wait: [Vec<f32>; 2],
    pos: usize,
    predelay: usize,
    low_cut: f32,
    high_cut: f32,
    cut: [f32; 2],
    dark: [f32; 2],
    started: bool,
    empty: bool,
}

impl Convolver {
    pub fn new(rate: f64) -> Self {
        let size = ((MAX_PREDELAY * rate) as usize + 2).next_power_of_two();
        Convolver {
            rate, head: [vec![0.0; NEAR], vec![0.0; NEAR]], recent: [vec![0.0; 2 * NEAR], vec![0.0; 2 * NEAR]],
            near: Level::new(NEAR), far: Level::new(BIG), fill: 0, turn: 0, playing: [vec![0.0; BIG], vec![0.0; BIG]],
            incoming: Vec::new(), loading: None, ready: None, gain: 1.0, fade: (1.0 / (FADE * rate)) as f32, waits: 0,
            wait: [vec![0.0; size], vec![0.0; size]], pos: 0, predelay: 0, low_cut: 0.0, high_cut: 1.0, cut: [0.0; 2], dark: [0.0; 2],
            started: false, empty: true,
        }
    }

    fn put(&mut self, ready: Ready) {
        let Ready { head, near, far } = ready;
        self.head = head;
        self.near.parts = near[0].len() / self.near.bins();
        self.far.parts = far[0].len() / self.far.bins();
        self.near.taps = near;
        self.far.taps = far;
        self.empty = false;
    }

    /// Se ha llenado una tanda corta.
    fn boundary(&mut self) {
        self.fill = 0;
        for recent in &mut self.recent {
            recent.copy_within(NEAR.., 0);
        }
        self.near.begin();
        self.near.add(0, usize::MAX);
        self.near.finish();
        // La larga, por turnos: al empezar, lo de la anterior ya está listo.
        self.turn = (self.turn + 1) % TURNS;
        if self.turn == 0 {
            for (playing, out) in self.playing.iter_mut().zip(&self.far.out) {
                playing.copy_from_slice(out);
            }
            self.waits = self.waits.saturating_sub(1);
            if self.gain == 0.0 && let Some(ready) = self.ready.take() {
                self.put(ready);
                self.waits = 3;
            }
            self.far.begin();
        } else if self.turn == TURNS - 1 {
            self.far.finish();
        } else {
            let each = self.far.parts.div_ceil(TURNS - 2);
            self.far.add((self.turn - 1) * each, self.turn * each);
        }
        if let Some(loading) = &mut self.loading
            && loading.step(&mut self.near, &mut self.far)
        {
            self.ready = self.loading.take().map(|l| l.ready);
        }
    }
}

impl Effect for Convolver {
    /// Los tres primeros parámetros (el sitio, su tamaño y lo que dura) ya van en la respuesta que llega.
    fn set(&mut self, param: usize, value: f64) {
        match param {
            3 => self.predelay = (value.clamp(0.0, MAX_PREDELAY) * self.rate).round() as usize,
            4 => self.low_cut = if value <= 20.0 { 0.0 } else { one_pole(value, self.rate) },
            5 => self.high_cut = if value >= 20000.0 { 1.0 } else { one_pole(value, self.rate) },
            _ => {}
        }
    }

    fn impulse(&mut self, frames: usize) -> Option<&mut [f32]> {
        let frames = frames.min((LONGEST * self.rate) as usize);
        self.incoming = vec![0.0; 2 * frames];
        Some(&mut self.incoming)
    }

    fn impulse_ready(&mut self) {
        let all = std::mem::take(&mut self.incoming);
        let (l, r) = all.split_at(all.len() / 2);
        let head = |x: &[f32]| (0..NEAR).rev().map(|i| x.get(i).copied().unwrap_or(0.0)).collect();
        let far = l.len().saturating_sub(FAR).div_ceil(BIG);
        self.near.reserve(FAR / NEAR - 1);
        self.far.reserve(far);
        let empty = || [Vec::new(), Vec::new()];
        let mut loading = Loading { ready: Ready { head: [head(l), head(r)], near: empty(), far: empty() }, ir: [l.to_vec(), r.to_vec()], at: NEAR };
        // La primera entra entera: al exportar, la primera nota ya tiene que tenerla.
        if self.empty {
            while !loading.step(&mut self.near, &mut self.far) {}
            self.put(loading.ready);
        } else {
            self.ready = None;
            self.loading = Some(loading);
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        self.started = true;
        let mask = self.wait[0].len() - 1;
        let mut done = 0;
        while done < l.len() {
            let n = (NEAR - self.fill).min(l.len() - done);
            for (side, x) in [&mut *l, &mut *r].into_iter().enumerate() {
                let x = &mut x[done..done + n];
                for (i, x) in x.iter_mut().enumerate() {
                    let pos = self.pos + i;
                    self.wait[side][pos & mask] = *x;
                    let mut v = self.wait[side][pos.wrapping_sub(self.predelay) & mask];
                    self.cut[side] += (v - self.cut[side]) * self.low_cut;
                    v -= self.cut[side];
                    self.dark[side] += (v - self.dark[side]) * self.high_cut;
                    let at = self.fill + i;
                    self.recent[side][NEAR + at] = self.dark[side];
                    self.near.input[side][NEAR + at] = self.dark[side];
                    self.far.input[side][BIG + self.turn * NEAR + at] = self.dark[side];
                }
                for (i, x) in x.iter_mut().enumerate() {
                    let at = self.fill + i;
                    let direct: f32 = self.recent[side][at + 1..=at + NEAR].iter().zip(&self.head[side]).map(|(a, b)| a * b).sum();
                    *x = direct + self.near.out[side][at] + self.playing[side][self.turn * NEAR + at];
                }
            }
            if self.ready.is_some() || self.waits > 0 || self.gain < 1.0 {
                let step = if self.ready.is_some() || self.waits > 0 { -self.fade } else { self.fade };
                for (l, r) in l[done..done + n].iter_mut().zip(&mut r[done..done + n]) {
                    self.gain = (self.gain + step).clamp(0.0, 1.0);
                    *l *= self.gain;
                    *r *= self.gain;
                }
            }
            self.pos = self.pos.wrapping_add(n);
            self.fill += n;
            done += n;
            if self.fill == NEAR {
                self.boundary();
            }
        }
    }

    fn reset(&mut self) {
        self.near.reset();
        self.far.reset();
        for x in self.recent.iter_mut().chain(&mut self.playing).chain(&mut self.wait) {
            x.fill(0.0);
        }
        (self.cut, self.dark) = ([0.0; 2], [0.0; 2]);
        (self.fill, self.turn) = (0, 0);
        self.started = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Una respuesta de ruido que se apaga, distinta en cada lado.
    fn space(frames: usize) -> [Vec<f32>; 2] {
        let mut seed = 7u32;
        [0, 1].map(|_| (0..frames).map(|i| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed as i32 as f32 / 2f32.powi(31)) * (-3.0 * i as f32 / frames as f32).exp() * 0.1
        }).collect())
    }

    fn load(c: &mut Convolver, ir: &[Vec<f32>; 2]) {
        let n = ir[0].len();
        let to = c.impulse(n).unwrap();
        to[..n].copy_from_slice(&ir[0]);
        to[n..].copy_from_slice(&ir[1]);
        c.impulse_ready();
    }

    fn slow(x: &[f32], h: &[f32]) -> Vec<f32> {
        (0..x.len()).map(|t| (0..h.len().min(t + 1)).map(|k| x[t - k] as f64 * h[k] as f64).sum::<f64>() as f32).collect()
    }

    #[test]
    fn da_lo_mismo_que_la_convolucion_de_toda_la_vida_con_cualquier_bloque() {
        // Dos golpes y un trozo de seno: lo bastante para notar un retraso o un trozo cambiado de sitio.
        let input: Vec<f32> = (0..20000).map(|i| match i {
            0 => 1.0,
            5001 => -0.5,
            9000..9400 => (i as f32 * 0.05).sin() * 0.2,
            _ => 0.0,
        }).collect();
        for frames in [1, 100, 128, 129, 3000, 4096, 4097, 11000] {
            let ir = space(frames);
            for block in [128, 100, 777] {
                let mut c = Convolver::new(48000.0);
                load(&mut c, &ir);
                let (mut l, mut r) = (input.clone(), input.clone());
                for (l, r) in l.chunks_mut(block).zip(r.chunks_mut(block)) {
                    c.process(l, r);
                }
                for (got, h) in [(&l, &ir[0]), (&r, &ir[1])] {
                    let want = slow(&input, h);
                    let worst = got.iter().zip(&want).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
                    assert!(worst < 2e-6, "{frames} en bloques de {block}: {worst}");
                }
            }
        }
    }

    #[test]
    fn cambiar_de_respuesta_mientras_suena_no_da_saltos_y_acaba_en_la_nueva() {
        let mut c = Convolver::new(48000.0);
        let (one, two) = (space(9000), [vec![0.5f32], vec![0.5f32]]);
        load(&mut c, &one);
        let input = |i: usize| (i as f32 * 0.02).sin() * 0.3;
        let mut out = Vec::new();
        for b in 0..400 {
            if b == 100 {
                load(&mut c, &two);
            }
            let mut l: Vec<f32> = (0..128).map(|i| input(b * 128 + i)).collect();
            let mut r = l.clone();
            c.process(&mut l, &mut r);
            out.extend(l);
        }
        let jump = |x: &[f32]| x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        assert!(jump(&out[12800..]) < jump(&out[2000..12800]).max(0.01) * 1.5, "{} {}", jump(&out[12800..]), jump(&out[2000..12800]));
        for (i, x) in out.iter().enumerate().skip(300 * 128) {
            assert!((x - input(i) * 0.5).abs() < 1e-5);
        }
    }

    #[test]
    fn el_retardo_previo_y_los_cortes() {
        let mut c = Convolver::new(48000.0);
        load(&mut c, &[vec![1.0], vec![1.0]]);
        c.set(3, 0.01);
        let mut l = vec![0.0; 1000];
        l[0] = 1.0;
        let mut r = l.clone();
        c.process(&mut l, &mut r);
        assert_eq!(l.iter().position(|x| x.abs() > 0.5), Some(480));
        c.set(5, 500.0);
        c.reset();
        let mut l: Vec<f32> = (0..9600).map(|i| (TAU * 8000.0 * i as f64 / 48000.0).sin() as f32).collect();
        let mut r = l.clone();
        c.process(&mut l, &mut r);
        assert!(l[4800..].iter().fold(0.0f32, |m, x| m.max(x.abs())) < 0.1);
    }

    #[test]
    fn sin_respuesta_no_suena() {
        let mut c = Convolver::new(48000.0);
        let (mut l, mut r) = (vec![1.0; 500], vec![1.0; 500]);
        c.process(&mut l, &mut r);
        assert!(l.iter().chain(&r).all(|x| *x == 0.0));
    }

    /// `cargo test --release -- --ignored coste_de_la_convolucion --nocapture`
    #[test]
    #[ignore]
    fn coste_de_la_convolucion() {
        for seconds in [0.5, 3.0, 10.0] {
            let mut c = Convolver::new(48000.0);
            load(&mut c, &space((seconds * 48000.0) as usize));
            let (mut l, mut r) = (vec![0.1f32; 128], vec![0.1f32; 128]);
            let (mut each, start) = (Vec::new(), std::time::Instant::now());
            for _ in 0..3750 {
                let t = std::time::Instant::now();
                c.process(&mut l, &mut r);
                each.push(t.elapsed().as_secs_f64() * 1e6);
            }
            let all = start.elapsed().as_secs_f64() * 10.0;
            each.sort_by(f64::total_cmp);
            println!("{seconds} s: {all:.2} % de media; un bloque, {:.0} us, y uno de cada cien, {:.0}", each[1875], each[3712]);
        }
    }
}
