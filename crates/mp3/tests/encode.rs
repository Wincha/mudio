//! Lo que se escribe lo lee otro, dura lo mismo y suena igual.

use mp3::Encoder;
use std::f32::consts::TAU;

const RATE: u32 = 44100;

fn encode(pcm: &[Vec<f32>], rate: u32, kbps: u32) -> Vec<u8> {
    let mut encoder = Encoder::new(rate, pcm.len(), kbps);
    let mut body = Vec::new();
    // A trozos desiguales: da lo mismo cómo llegue.
    let mut from = 0;
    for size in [1000, 5000, 1, 777].into_iter().cycle() {
        if from >= pcm[0].len() {
            break;
        }
        let to = (from + size).min(pcm[0].len());
        body.extend(encoder.push(&pcm.iter().map(|c| &c[from..to]).collect::<Vec<_>>()));
        from = to;
    }
    body.extend(encoder.finish());
    let mut out = encoder.header();
    out.extend(body);
    out
}

fn decode(bytes: &[u8]) -> Vec<Vec<f32>> {
    let out = nanomp3::decode_all::<f32>(bytes);
    assert!(!out.format_changed && out.layer == 3);
    let n = out.channels.unwrap().num() as usize;
    (0..n).map(|c| out.samples.iter().skip(c).step_by(n).copied().collect()).collect()
}

/// Lo que se separa lo leído de lo escrito, en decibelios por debajo.
fn snr(a: &[f32], b: &[f32]) -> f32 {
    let (mut signal, mut noise) = (0.0f64, 1e-20f64);
    for (x, y) in a.iter().zip(b) {
        signal += (*x as f64).powi(2);
        noise += (*x as f64 - *y as f64).powi(2);
    }
    (10.0 * (signal / noise).log10()) as f32
}

fn sine(hz: f32, gain: f32, seconds: f32, rate: u32) -> Vec<f32> {
    (0..(seconds * rate as f32) as usize).map(|i| gain * (TAU * hz * i as f32 / rate as f32).sin()).collect()
}

fn noise(seconds: f32, gain: f32, mut seed: u32) -> Vec<f32> {
    (0..(seconds * RATE as f32) as usize)
        .map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            gain * (seed as i32 as f32 / i32::MAX as f32)
        })
        .collect()
}

#[test]
fn a_tone_comes_back() {
    for rate in [44100, 48000, 32000] {
        for hz in [60.0, 440.0, 3000.0, 9000.0] {
            let x = sine(hz, 0.5, 1.0, rate);
            let out = decode(&encode(&[x.clone(), x.clone()], rate, 192));
            assert_eq!(out.len(), 2);
            assert_eq!(out[0].len(), x.len(), "{rate} {hz}");
            let snr = snr(&x, &out[0]);
            assert!(snr > 40.0, "{rate} {hz} Hz: {snr} dB");
        }
    }
}

#[test]
// Un ruido es lo más difícil, y lo que pasa de 19 o 20 kHz no se guarda: de ahí no puede pasar mucho.
fn noise_comes_back_better_with_more_bits() {
    let x = [noise(2.0, 0.3, 1), noise(2.0, 0.3, 2)];
    let at = |kbps| {
        let bytes = encode(&x, RATE, kbps);
        // Caudal fijo: ocupa lo que dice.
        let expected = (2.0 + 0.05) * kbps as f32 * 125.0;
        assert!((bytes.len() as f32 / expected - 1.0).abs() < 0.03, "{kbps}: {} bytes", bytes.len());
        snr(&x[0], &decode(&bytes)[0])
    };
    let (low, middle, high) = (at(128), at(192), at(320));
    assert!(low > 3.0 && middle > low + 2.0 && high > middle + 2.0, "{low} {middle} {high}");
}

/// Un golpe en medio del silencio: lo que suena antes de él.
#[test]
fn a_hit_is_not_heard_before_it_happens() {
    let n = RATE as usize;
    for at in (0..8).map(|i| n / 2 + i * 157) {
        let mut x = noise(1.0, 0.8, 3);
        for (i, v) in x.iter_mut().enumerate() {
            *v *= if i < at { 0.0 } else { (-((i - at) as f32) / 400.0).exp() };
        }
        let y = &decode(&encode(&[x.clone(), x.clone()], RATE, 192))[0];
        let loud = |x: &[f32]| 10.0 * (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32 + 1e-12).log10();
        // A 6 ms ya no se tapa nada.
        let before = loud(&y[at - 2000..at - 265]) - loud(&x[at..at + 400]);
        assert!(before < -60.0, "{at}: {before} dB");
    }
}

#[test]
fn anything_fits() {
    // De nada sale un archivo sin nada.
    assert!(encode(&[vec![]], RATE, 128).len() > 400);
    let n = RATE as usize / 2;
    let square: Vec<f32> = (0..n).map(|i| if i / 50 % 2 == 0 { 1.0 } else { -1.0 }).collect();
    let clicks: Vec<f32> = (0..n).map(|i| if i % 1500 == 0 { 1.0 } else { 0.0 }).collect();
    let tiny = sine(1000.0, 1e-6, 0.5, RATE);
    let over: Vec<f32> = noise(0.5, 4.0, 5);
    for x in [vec![0.0; n], square, clicks, tiny, over, vec![0.5], vec![1.0; n]] {
        for (kbps, channels) in [(128, 2), (320, 2), (64, 2), (128, 1), (320, 1)] {
            let bytes = encode(&vec![x.clone(); channels], RATE, kbps);
            let out = decode(&bytes);
            assert_eq!((out.len(), out[0].len()), (channels, x.len()), "{kbps} {channels}");
            assert!(out[0].iter().all(|v| v.abs() < 9.0));
        }
    }
}

/// Dos lados que no se parecen no se mezclan, y dos iguales salen iguales.
#[test]
fn sides_stay_apart() {
    let (a, b) = (sine(500.0, 0.4, 1.0, RATE), sine(1700.0, 0.4, 1.0, RATE));
    let out = decode(&encode(&[a.clone(), b.clone()], RATE, 128));
    assert!(snr(&a, &out[0]) > 25.0 && snr(&b, &out[1]) > 25.0);
    let same = decode(&encode(&[a.clone(), a], RATE, 128));
    assert_eq!(same[0], same[1]);
}

/// Lo que dice la cabecera: cuántas tramas, cuántos bytes y dónde empieza la música.
#[test]
fn header_tells_the_length() {
    let bytes = encode(&[sine(440.0, 0.5, 1.0, 48000)], 48000, 128);
    assert_eq!(&bytes[4 + 17..4 + 21], b"Info");
    let number = |at: usize| u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
    // Cada trama son 384 bytes, y la primera es la de la información.
    assert_eq!(number(29), bytes.len() / 384 - 1);
    assert_eq!(number(33), bytes.len());
}
