//! De la hora de una pulsación al frame en que tiene que sonar.

use super::sequencer::round;

/// Lo que se recuerda del desfase, en ms.
const WINDOW: f64 = 2000.0;
/// Lo más que espera una nota, y desde cuánto un salto es que el audio ha estado parado, en segundos.
const MOST: f64 = 0.05;
const RESYNC: f64 = 0.1;

/// Traduce la hora de una pulsación a un frame, con retraso constante.
///
/// El dispositivo pide el audio en bloques (10 ms en Windows). Empezar cada nota «cuanto antes» la lleva al principio del bloque
/// siguiente, y el retraso varía de un golpe a otro. Aquí todas esperan lo que esperaría la peor, así que el ritmo se conserva.
pub struct LiveClock {
    rate: f64,
    /// Máximo del desfase entre el audio y el reloj en dos ventanas seguidas, para olvidar valores viejos.
    current: f64,
    previous: f64,
    window: f64,
}

impl LiveClock {
    pub fn new(rate: f64) -> Self {
        LiveClock { rate, current: f64::NEG_INFINITY, previous: f64::NEG_INFINITY, window: 0.0 }
    }

    fn frames(&self, ms: f64) -> f64 {
        ms / 1000.0 * self.rate
    }
    fn offset(&self) -> f64 {
        self.current.max(self.previous)
    }

    /// `end`: el frame siguiente al último calculado. `now`: la hora, en ms.
    pub fn observe(&mut self, end: f64, now: f64) {
        let offset = end - self.frames(now);
        if offset < self.offset() - RESYNC * self.rate {
            // El audio ha estado parado: lo anterior ya no vale.
            (self.current, self.previous, self.window) = (f64::NEG_INFINITY, f64::NEG_INFINITY, now);
        } else if (now - self.window).abs() > WINDOW {
            (self.previous, self.current, self.window) = (self.current, f64::NEG_INFINITY, now);
        }
        self.current = self.current.max(offset);
    }

    pub fn frame_at(&self, pressed: f64, next: f64) -> f64 {
        round((self.offset() + self.frames(pressed)).max(next).min(next + MOST * self.rate))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48000.0;
    const T0: f64 = 1_700_000_000_000.0;

    /// Un dispositivo que pide bloques de 480 frames cada 10 ms.
    fn run(clock: &mut LiveClock, from: usize, blocks: usize, stall: f64) -> f64 {
        (from..from + blocks).for_each(|b| clock.observe((b + 1) as f64 * 480.0, T0 + b as f64 * 10.0 + stall));
        (from + blocks) as f64 * 480.0
    }

    #[test]
    fn el_retraso_es_el_mismo_caiga_donde_caiga_la_pulsacion() {
        let mut clock = LiveClock::new(SR);
        let next = run(&mut clock, 0, 100, 0.0);
        for ms in [0.0, 3.0, 6.0, 9.0] {
            assert_eq!(clock.frame_at(T0 + 990.0 + ms, next) - ms * 48.0, next);
        }
        // Nunca cae en el pasado ni se aleja más de 50 ms. Sin referencia todavía, cuanto antes.
        assert_eq!(clock.frame_at(T0 + 500.0, next), next);
        assert_eq!(clock.frame_at(T0 + 5000.0, next), next + 2400.0);
        assert_eq!(LiveClock::new(SR).frame_at(T0, 128.0), 128.0);
    }

    #[test]
    fn se_vuelve_a_ajustar_tras_una_pausa_y_olvida_un_bloque_adelantado() {
        let mut clock = LiveClock::new(SR);
        run(&mut clock, 0, 100, 0.0);
        let next = run(&mut clock, 100, 1, 30_000.0);
        assert_eq!(clock.frame_at(T0 + 1000.0 + 30_000.0 + 4.0, next), next + 4.0 * 48.0);
        let mut clock = LiveClock::new(SR);
        clock.observe(480.0 + 960.0, T0);
        let next = run(&mut clock, 1, 500, 0.0);
        assert_eq!(clock.frame_at(T0 + 5000.0, next), next);
    }
}
