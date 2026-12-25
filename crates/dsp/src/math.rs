//! Cuentas que se hacen muchas veces por segundo, sin pasar por la función de potencias, que vale para todo y tarda diez veces más.

/// 2 elevado a `x`. Falla en menos de una parte en un billón.
#[inline]
pub fn exp2(x: f64) -> f64 {
    let x = x.clamp(-1000.0, 1000.0);
    let whole = (x + 0.5).floor();
    let t = (x - whole) * std::f64::consts::LN_2;
    // La serie de la exponencial, de medio a medio: con diez términos ya no se nota lo que falta.
    let part = [10.0, 9.0, 8.0, 7.0, 6.0, 5.0, 4.0, 3.0, 2.0, 1.0].into_iter().fold(1.0, |sum, n| 1.0 + sum * t * (1.0 / n));
    part * f64::from_bits(((whole as i64 + 1023) as u64) << 52)
}

/// De decibelios a por cuánto se multiplica.
#[inline]
pub fn from_db(db: f64) -> f64 {
    exp2(db * (std::f64::consts::LOG2_10 / 20.0))
}

/// Hercios de una nota: el La de en medio es la 69.
#[inline]
pub fn hertz(note: f64) -> f64 {
    440.0 * exp2((note - 69.0) / 12.0)
}

/// Lo que queda de lo que realza un filtro, de 0 a 1: a tope, un pico de unos 25 dB.
#[inline]
pub fn damping(resonance: f64) -> f64 {
    exp2(resonance * -4.643_856_189_774_724)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn they_are_the_powers_they_say() {
        let mut worst = 0.0f64;
        for i in -40_000..40_000 {
            let x = i as f64 * 0.001_234_5;
            worst = worst.max((exp2(x) / 2f64.powf(x) - 1.0).abs());
        }
        assert!(worst < 1e-12, "{worst:e}");
        assert_eq!([exp2(0.0), exp2(3.0), exp2(-1.0)], [1.0, 8.0, 0.5]);
        assert!(exp2(-5000.0) >= 0.0 && exp2(-5000.0) < 1e-300 && exp2(5000.0).is_finite());
        assert!((from_db(-6.0) - 10f64.powf(-0.3)).abs() < 1e-12);
        assert!((hertz(57.0) - 220.0).abs() < 1e-9);
        assert!((damping(0.7) - 0.04f64.powf(0.7)).abs() < 1e-12);
    }
}
