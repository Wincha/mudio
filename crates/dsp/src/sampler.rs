//! Mismo algoritmo que `src/core/sampler.ts`.

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Attack,
    Decay,
    Sustain,
    Release,
}

pub struct Note {
    /// Identifica la nota para `note_off`.
    pub id: f64,
    pub when: f64,
    pub duration: f64,
    pub note: f64,
    pub root: f64,
    pub velocity: f64,
    pub start: f64,
    pub end: f64,
    pub delay: f64,
    pub attack: f64,
    pub hold: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
    /// Fundido mínimo, en segundos, al soltar, robar, parar o llegar a un fin recortado.
    pub declick: f64,
}

#[derive(Clone)]
struct Voice {
    active: bool,
    order: u64,
    start_frame: f64,
    pos: f64,
    end_pos: f64,
    rate: f64,
    gain: f32,
    gate_left: f64,
    stage: Stage,
    stage_left: f64,
    level: f64,
    inc: f64,
    decay: f64,
    sustain: f64,
    release: f64,
}

impl Voice {
    fn idle() -> Self {
        Voice {
            active: false, order: 0, start_frame: 0.0, pos: 0.0, end_pos: 0.0, rate: 1.0,
            gain: 1.0, gate_left: 0.0, stage: Stage::Attack, stage_left: 0.0, level: 0.0,
            inc: 0.0, decay: 0.0, sustain: 1.0, release: 0.0,
        }
    }

    fn enter_decay(&mut self) {
        if self.decay > 0.0 {
            self.stage = Stage::Decay;
            self.level = 1.0;
            self.stage_left = self.decay;
            self.inc = (self.sustain - 1.0) / self.decay;
        } else {
            self.enter_sustain();
        }
    }

    fn enter_sustain(&mut self) {
        self.stage = Stage::Sustain;
        self.level = self.sustain;
        self.inc = 0.0;
        self.stage_left = f64::INFINITY;
    }

    fn enter_release(&mut self) {
        self.stage = Stage::Release;
        if self.release > 0.0 {
            self.stage_left = self.release;
            self.inc = -self.level / self.release;
        } else {
            self.active = false;
        }
    }
}

pub struct Sampler {
    out_rate: f64,
    voices: Vec<Voice>,
    data: Vec<f32>,
    frames: usize,
    sample_rate: f64,
    counter: u64,
}

impl Sampler {
    pub fn new(out_rate: f64, max_voices: usize) -> Self {
        Sampler {
            out_rate,
            voices: vec![Voice::idle(); max_voices],
            data: Vec::new(),
            frames: 0,
            sample_rate: out_rate,
            counter: 0,
        }
    }

    pub fn alloc_sample(&mut self, frames: usize, channels: usize, sample_rate: f64) -> &mut [f32] {
        self.stop_all();
        self.data = vec![0.0; frames * channels];
        self.frames = frames;
        self.sample_rate = sample_rate;
        &mut self.data
    }

    pub fn active_voices(&self) -> usize {
        self.voices.iter().filter(|v| v.active).count()
    }

    pub fn stop_all(&mut self) {
        self.voices.iter_mut().for_each(|v| v.active = false);
    }

    pub fn note_off(&mut self, _id: f64) {}

    pub fn note_on(&mut self, n: &Note) {
        let Some(slot) = self
            .voices
            .iter()
            .enumerate()
            .min_by_key(|(_, v)| if v.active { v.order + 1 } else { 0 })
            .map(|(i, _)| i)
        else {
            return;
        };
        let out = self.out_rate;
        let v = &mut self.voices[slot];
        v.active = true;
        v.order = self.counter;
        self.counter += 1;
        v.start_frame = (n.when * out).round();
        v.pos = (n.start * self.sample_rate).round().max(0.0);
        v.end_pos = (n.end * self.sample_rate).round().min(self.frames as f64);
        v.rate = 2f64.powf((n.note - n.root) / 12.0) * self.sample_rate / out;
        v.gain = n.velocity as f32;
        v.gate_left = (n.duration * out).round();
        v.decay = (n.decay * out).round();
        v.sustain = n.sustain;
        v.release = (n.release * out).round();
        let attack = (n.attack * out).round();
        if attack > 0.0 {
            v.stage = Stage::Attack;
            v.level = 0.0;
            v.stage_left = attack;
            v.inc = 1.0 / attack;
        } else {
            v.enter_decay();
        }
    }

    /// Suma las voces activas en `l` y `r`. `frame` es el primer frame del bloque.
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32], frame: f64) {
        let len = l.len() as f64;
        let left = &self.data[..self.frames];
        let right = (self.data.len() > self.frames).then(|| &self.data[self.frames..]);
        for v in self.voices.iter_mut() {
            if v.active && v.start_frame < frame + len {
                render_voice(v, left, right, l, r, frame);
            }
        }
    }
}

fn render_voice(
    v: &mut Voice, left: &[f32], right: Option<&[f32]>, l: &mut [f32], r: &mut [f32], frame: f64,
) {
    let mut i = (v.start_frame - frame).max(0.0) as usize;
    v.start_frame = f64::NEG_INFINITY;

    while v.active && i < l.len() {
        if v.gate_left == 0.0 && v.stage != Stage::Release {
            v.enter_release();
            continue;
        }
        let sample_left = ((v.end_pos - v.pos) / v.rate).ceil();
        if sample_left <= 0.0 {
            v.active = false;
            break;
        }
        let mut count = ((l.len() - i) as f64).min(v.stage_left).min(sample_left);
        if v.stage != Stage::Release {
            count = count.min(v.gate_left);
        }
        let stop = i + count as usize;
        let (mut pos, mut level) = (v.pos, v.level);
        for (ol, or) in l[i..stop].iter_mut().zip(&mut r[i..stop]) {
            let k = pos as usize;
            let t = (pos - k as f64) as f32;
            let g = level as f32 * v.gain;
            let a = hermite(left, k, t) * g;
            *ol += a;
            *or += right.map_or(a, |right| hermite(right, k, t) * g);
            pos += v.rate;
            level += v.inc;
        }
        i = stop;
        v.pos = pos;
        v.level = level;
        v.stage_left -= count;
        if v.stage != Stage::Release {
            v.gate_left -= count;
        }
        if v.stage_left == 0.0 {
            match v.stage {
                Stage::Attack => v.enter_decay(),
                Stage::Decay => v.enter_sustain(),
                Stage::Sustain => {}
                Stage::Release => v.active = false,
            }
        }
    }
}

/// Interpolación cúbica de 4 puntos (Catmull-Rom), repitiendo los extremos.
#[inline(always)]
fn hermite(s: &[f32], k: usize, t: f32) -> f32 {
    let last = s.len() - 1;
    let k = k.min(last);
    let a = s[k.saturating_sub(1)];
    let b = s[k];
    let c = s[(k + 1).min(last)];
    let d = s[(k + 2).min(last)];
    let c1 = 0.5 * (c - a);
    let c2 = a - 2.5 * b + 2.0 * c - 0.5 * d;
    let c3 = 0.5 * (d - a) + 1.5 * (b - c);
    ((c3 * t + c2) * t + c1) * t + b
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48000.0;

    fn note() -> Note {
        Note {
            id: 0.0, delay: 0.0, hold: 0.0, declick: 0.0, when: 0.0, duration: 0.5, note: 60.0, root: 60.0, velocity: 1.0, start: 0.0,
            end: f64::INFINITY, attack: 0.0, decay: 0.0, sustain: 1.0, release: 0.0,
        }
    }

    fn render(pcm: &[f32], notes: &[Note], frames: usize, voices: usize) -> (Vec<f32>, usize) {
        let mut s = Sampler::new(SR, voices);
        s.alloc_sample(pcm.len(), 1, SR).copy_from_slice(pcm);
        notes.iter().for_each(|n| s.note_on(n));
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            s.process(l, r, (b * 128) as f64);
        }
        assert_eq!(l, r);
        (l, s.active_voices())
    }

    fn ramp() -> Vec<f32> {
        (0..48000).map(|i| i as f32).collect()
    }

    #[test]
    fn starts_on_exact_frame() {
        let (l, _) = render(&[1.0; 48000], &[Note { when: 1000.0 / SR, ..note() }], 2048, 8);
        assert_eq!((l[999], l[1000]), (0.0, 1.0));
    }

    #[test]
    fn plays_only_the_fragment_and_frees_the_voice() {
        let n = Note { start: 100.0 / SR, end: 200.0 / SR, ..note() };
        let (l, active) = render(&ramp(), &[n], 1024, 8);
        assert_eq!((l[0], l[99], l[100], active), (100.0, 199.0, 0.0, 0));
    }

    #[test]
    fn octave_up_reads_twice_as_fast() {
        let (l, _) = render(&ramp(), &[Note { note: 72.0, ..note() }], 256, 8);
        assert!((l[50] - 100.0).abs() < 1e-3);
    }

    #[test]
    fn linear_adsr() {
        let n = Note { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n], 48000, 8);
        for (i, want) in [(2400, 0.5), (4800, 1.0), (7200, 0.75), (14400, 0.5), (26400, 0.25), (28900, 0.0)] {
            assert!((l[i] - want).abs() < 0.01, "frame {i}: {} != {want}", l[i]);
        }
    }

    #[test]
    fn steals_the_oldest_voice() {
        let notes = [0.1, 0.2, 0.4].map(|velocity| Note { velocity, ..note() });
        let (l, active) = render(&[1.0; 48000], &notes, 128, 2);
        assert!((l[64] - 0.6).abs() < 1e-6);
        assert_eq!(active, 2);
    }

    fn max_step(x: &[f32]) -> f32 {
        x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max)
    }

    /// Sampler con señal constante, para oír solo la envolvente.
    fn dc(voices: usize) -> Sampler {
        let mut s = Sampler::new(SR, voices);
        s.alloc_sample(96000, 1, SR).fill(1.0);
        s
    }

    fn run(s: &mut Sampler, from: usize, frames: usize) -> Vec<f32> {
        let (mut l, mut r) = (vec![0.0; frames], vec![0.0; frames]);
        for (b, (l, r)) in l.chunks_mut(128).zip(r.chunks_mut(128)).enumerate() {
            s.process(l, r, (from + b * 128) as f64);
        }
        l
    }

    fn held(id: f64) -> Note {
        Note { id, duration: f64::INFINITY, release: 0.1, declick: 0.003, ..note() }
    }

    #[test]
    fn note_off_releases_only_that_note() {
        let mut s = dc(8);
        s.note_on(&Note { velocity: 0.25, ..held(1.0) });
        s.note_on(&Note { velocity: 0.5, ..held(2.0) });
        assert_eq!(run(&mut s, 0, 12800)[12799], 0.75);
        s.note_off(2.0);
        let l = run(&mut s, 12800, 6400);
        assert!((l[2400] - 0.5).abs() < 0.01, "{}", l[2400]);
        assert_eq!((l[6000], s.active_voices()), (0.25, 1));
    }

    #[test]
    fn delay_and_hold_stages() {
        let n = Note { delay: 0.1, attack: 0.1, hold: 0.1, decay: 0.1, sustain: 0.5, duration: 1.0, ..note() };
        let (l, _) = render(&[1.0; 48000], &[n], 24000, 8);
        for (i, want) in [(4700, 0.0), (7200, 0.5), (9700, 1.0), (14300, 1.0), (16800, 0.75), (20000, 0.5)] {
            assert!((l[i] - want).abs() < 0.01, "frame {i}: {} != {want}", l[i]);
        }
    }

    #[test]
    fn declick_smooths_release_zero_steal_and_stop() {
        let limit = 1.0 / (0.003 * 48000.0) + 1e-3;
        let mut s = dc(1);
        s.note_on(&Note { release: 0.0, attack: 0.01, ..held(1.0) });
        run(&mut s, 0, 1280);
        s.note_off(1.0);
        assert!(max_step(&run(&mut s, 1280, 1280)) < limit);

        s.note_on(&Note { attack: 0.01, ..held(2.0) });
        run(&mut s, 2560, 1280);
        s.note_on(&Note { attack: 0.01, ..held(3.0) });
        assert!(max_step(&run(&mut s, 3840, 1280)) < limit * 1.5, "robo");
        assert_eq!(s.active_voices(), 1);

        s.stop_all();
        let l = run(&mut s, 5120, 1280);
        assert!(l[0] > 0.9 && max_step(&l) < limit, "stop");
        assert_eq!(s.active_voices(), 0);
    }

    #[test]
    fn declick_fades_a_trimmed_end_but_not_the_natural_one() {
        let trimmed = Note { end: 0.02, declick: 0.003, ..note() };
        let (l, _) = render(&[1.0; 48000], &[trimmed], 1280, 8);
        assert!(max_step(&l) < 0.01 && l[700] == 1.0 && l[960] == 0.0);
        let (l, _) = render(&[1.0; 960], &[Note { declick: 0.003, ..note() }], 1280, 8);
        assert_eq!((l[959], l[960]), (1.0, 0.0));
    }

    #[test]
    fn stopping_discards_notes_not_started_yet() {
        let mut s = dc(8);
        s.note_on(&Note { when: 0.1, ..held(1.0) });
        s.stop_all();
        assert!(run(&mut s, 0, 9600).iter().all(|x| *x == 0.0));
    }
}
