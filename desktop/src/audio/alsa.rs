//! El audio de Linux (ALSA), sin pasar por la ventana. «default» es lo que tenga puesto el sistema, que casi siempre es PipeWire o
//! PulseAudio y deja sonar a los demás programas; una tarjeta por su nombre se coge entera, y es por donde menos se tarda. La
//! biblioteca, que es del sistema, se busca al usarla.

use std::ffi::{CStr, CString, c_char, c_int, c_long, c_uint, c_ulong, c_void};
use std::fmt;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, LazyLock};
use std::thread;
use std::time::Duration;

use super::{Format, Source, Wish, input};
use crate::library;

type Handle = *mut c_void;
type Frames = c_long;

library! { c"libasound.so.2":
    snd_strerror(c_int) -> *const c_char;
    snd_card_next(*mut c_int) -> c_int;
    snd_card_get_name(c_int, *mut *mut c_char) -> c_int;
    snd_ctl_open(*mut Handle, *const c_char, c_int) -> c_int;
    snd_ctl_close(Handle) -> c_int;
    snd_ctl_pcm_next_device(Handle, *mut c_int) -> c_int;
    snd_ctl_pcm_info(Handle, Handle) -> c_int;
    snd_pcm_info_sizeof() -> usize;
    snd_pcm_info_set_device(Handle, c_uint) -> ();
    snd_pcm_info_set_stream(Handle, c_int) -> ();
    snd_pcm_info_get_name(Handle) -> *const c_char;
    snd_pcm_open(*mut Handle, *const c_char, c_int, c_int) -> c_int;
    snd_pcm_close(Handle) -> c_int;
    snd_pcm_hw_params_sizeof() -> usize;
    snd_pcm_hw_params_any(Handle, Handle) -> c_int;
    snd_pcm_hw_params_set_access(Handle, Handle, c_int) -> c_int;
    snd_pcm_hw_params_set_format(Handle, Handle, c_int) -> c_int;
    snd_pcm_hw_params_set_channels(Handle, Handle, c_uint) -> c_int;
    snd_pcm_hw_params_set_rate_resample(Handle, Handle, c_uint) -> c_int;
    snd_pcm_hw_params_set_rate_near(Handle, Handle, *mut c_uint, *mut c_int) -> c_int;
    snd_pcm_hw_params_set_period_size_near(Handle, Handle, *mut c_ulong, *mut c_int) -> c_int;
    snd_pcm_hw_params_set_buffer_size_near(Handle, Handle, *mut c_ulong) -> c_int;
    snd_pcm_hw_params(Handle, Handle) -> c_int;
    snd_pcm_sw_params_sizeof() -> usize;
    snd_pcm_sw_params_current(Handle, Handle) -> c_int;
    snd_pcm_sw_params_set_start_threshold(Handle, Handle, c_ulong) -> c_int;
    snd_pcm_sw_params_set_avail_min(Handle, Handle, c_ulong) -> c_int;
    snd_pcm_sw_params(Handle, Handle) -> c_int;
    snd_pcm_start(Handle) -> c_int;
    snd_pcm_drop(Handle) -> c_int;
    snd_pcm_wait(Handle, c_int) -> c_int;
    snd_pcm_avail_update(Handle) -> Frames;
    snd_pcm_delay(Handle, *mut Frames) -> c_int;
    snd_pcm_recover(Handle, c_int, c_int) -> c_int;
    snd_pcm_writei(Handle, *const f32, c_ulong) -> Frames;
    snd_pcm_readi(Handle, *mut f32, c_ulong) -> Frames;
}

unsafe extern "C" {
    fn clock_gettime(clock: c_int, now: *mut [i64; 2]) -> c_int;
    fn free(at: *mut c_void);
    fn pthread_self() -> c_ulong;
    fn pthread_setschedparam(thread: c_ulong, policy: c_int, priority: *const c_int) -> c_int;
}

const INTERLEAVED: c_int = 3;
/// Muestras de 32 bits en coma flotante, como las que hace el motor. Lo que no las entienda, las convierte ALSA.
const FLOAT: c_int = 14;
const OUT: c_int = 0;
const IN: c_int = 1;
/// Periodos que se llevan por delante. Se empieza con lo menos posible, y a cada corte se abre otra vez con uno más. Lo que se graba puede
/// esperar sin que eso lo retrase.
const MOST: usize = 10;
const LEAST: usize = 2;
/// Por PipeWire o PulseAudio, que ya llevan lo suyo.
const SHARED: usize = 3;
/// Los cortes de recién abierto no cuentan: en segundos.
const CALM: f64 = 0.2;
const SYSTEM: &str = "default";
/// Lo que se pide de cada vez si no se elige, en segundos.
const PERIOD: f64 = 0.008;
/// Lo que se espera a la tarjeta antes de darla por perdida, en milisegundos.
const LOST: c_int = 2000;
/// Cada cuánto se mira si ha cambiado algo: ALSA no avisa.
const LOOK: Duration = Duration::from_secs(2);

#[derive(Debug)]
pub struct Fault(String);
impl fmt::Display for Fault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Fault {}
pub type Result<T> = std::result::Result<T, Fault>;

static ALSA: LazyLock<Option<Library>> = LazyLock::new(Library::load);
fn alsa() -> Result<&'static Library> {
    ALSA.as_ref().ok_or_else(|| Fault("no está ALSA".into()))
}

/// Lo que contesta, o el error que sea.
fn check(code: impl Into<i64>) -> Result<i64> {
    let code = code.into();
    if code >= 0 {
        return Ok(code);
    }
    // SAFETY: da un texto fijo para cualquier número.
    Err(Fault(unsafe { CStr::from_ptr((alsa()?.snd_strerror)(code as c_int)) }.to_string_lossy().into_owned()))
}

/// La hora, en segundos del reloj que no se atrasa: el mismo de `performance.now()`.
pub fn seconds() -> f64 {
    const MONOTONIC: c_int = 1;
    let mut now = [0; 2];
    // SAFETY: solo escribe ahí.
    unsafe { clock_gettime(MONOTONIC, &mut now) };
    now[0] as f64 + now[1] as f64 / 1e9
}

/// La prioridad del audio, si el sistema la da a este usuario. Sin ella también suena.
pub fn hurry() {
    const FIFO: c_int = 1;
    // SAFETY: solo cambia el hilo que llama.
    unsafe { pthread_setschedparam(pthread_self(), FIFO, &20) };
}

/// Sitio para algo de ALSA, que dice lo que ocupa.
fn space(bytes: usize) -> Vec<u64> {
    vec![0; bytes.div_ceil(8)]
}

/// Un equipo abierto.
struct Pcm(Handle);
impl Drop for Pcm {
    fn drop(&mut self) {
        if let Ok(a) = alsa() {
            // SAFETY: está abierto, y se cierra una vez.
            unsafe { (a.snd_pcm_drop)(self.0); (a.snd_pcm_close)(self.0) };
        }
    }
}
impl Pcm {
    fn open(name: &str, stream: c_int) -> Result<Self> {
        let name = CString::new(name).map_err(|_| Fault("nombre raro".into()))?;
        let mut at = null_mut();
        // SAFETY: el nombre es de C, y `at`, donde se escribe.
        check(unsafe { (alsa()?.snd_pcm_open)(&mut at, name.as_ptr(), stream, 0) })?;
        Ok(Pcm(at))
    }
}

/// Las tarjetas: su nombre para el usuario y para ALSA. Por `plughw`, que cambia lo que ellas no entiendan.
fn all(stream: c_int) -> Result<Vec<(String, String)>> {
    let a = alsa()?;
    let mut found = Vec::new();
    let mut card = -1;
    // SAFETY: cada cosa se usa como dice ALSA, y lo que se abre se cierra.
    unsafe {
        while (a.snd_card_next)(&mut card) == 0 && card >= 0 {
            let (mut name, mut ctl) = (null_mut(), null_mut());
            let place = CString::new(format!("hw:{card}")).expect("sin ceros");
            if (a.snd_ctl_open)(&mut ctl, place.as_ptr(), 0) < 0 {
                continue;
            }
            let title = if (a.snd_card_get_name)(card, &mut name) == 0 { CStr::from_ptr(name).to_string_lossy().into_owned() } else { format!("{card}") };
            free(name.cast());
            let mut device = -1;
            while (a.snd_ctl_pcm_next_device)(ctl, &mut device) == 0 && device >= 0 {
                let mut info = space((a.snd_pcm_info_sizeof)());
                let info = info.as_mut_ptr().cast();
                (a.snd_pcm_info_set_device)(info, device as c_uint);
                (a.snd_pcm_info_set_stream)(info, stream);
                // Las que solo son del otro lado dan error.
                if (a.snd_ctl_pcm_info)(ctl, info) >= 0 {
                    let part = CStr::from_ptr((a.snd_pcm_info_get_name)(info)).to_string_lossy();
                    let name = if part.is_empty() || part == title { title.clone() } else { format!("{title} · {part}") };
                    found.push((name, format!("plughw:{card},{device}")));
                }
            }
            (a.snd_ctl_close)(ctl);
        }
    }
    Ok(found)
}

pub fn devices(input: bool) -> Vec<String> {
    all(if input { IN } else { OUT }).map_or_else(|_| Vec::new(), |d| d.into_iter().map(|(name, _)| name).collect())
}

/// Cómo lo llama ALSA: sin nombre, o si ya no está, lo que tenga puesto el sistema.
pub fn id_of(input: bool, name: Option<&str>) -> Result<String> {
    let found = name.and_then(|name| all(if input { IN } else { OUT }).ok()?.into_iter().find(|(n, _)| n == name));
    Ok(found.map_or_else(|| SYSTEM.into(), |(_, id)| id))
}

/// La frecuencia de ese equipo: 48 kHz, o la más parecida que tenga.
pub fn rate_of(name: Option<&str>) -> Result<f64> {
    let pcm = Pcm::open(&id_of(false, name)?, OUT)?;
    let a = alsa()?;
    let mut rate = 48000;
    // SAFETY: `params` es del tamaño que dice ALSA.
    unsafe {
        let mut params = space((a.snd_pcm_hw_params_sizeof)());
        let params = params.as_mut_ptr().cast();
        check((a.snd_pcm_hw_params_any)(pcm.0, params))?;
        // Sin contar con lo que sepa cambiar ALSA.
        (a.snd_pcm_hw_params_set_rate_resample)(pcm.0, params, 0);
        check((a.snd_pcm_hw_params_set_rate_near)(pcm.0, params, &mut rate, null_mut()))?;
    }
    Ok(f64::from(rate))
}

/// Preparado para `wish`, con sitio para esos periodos. Con él, los frames que caben.
fn open(input: bool, wish: &Wish, periods: usize) -> Result<(Pcm, Format, usize)> {
    let pcm = Pcm::open(&id_of(input, wish.device.as_deref())?, if input { IN } else { OUT })?;
    let a = alsa()?;
    let (mut rate, mut period) = (wish.rate.round() as c_uint, (wish.period.unwrap_or(PERIOD) * wish.rate).round().max(32.0) as c_ulong);
    // SAFETY: igual que arriba, y en el orden que pide ALSA.
    unsafe {
        let mut params = space((a.snd_pcm_hw_params_sizeof)());
        let params = params.as_mut_ptr().cast();
        check((a.snd_pcm_hw_params_any)(pcm.0, params))?;
        check((a.snd_pcm_hw_params_set_access)(pcm.0, params, INTERLEAVED))?;
        check((a.snd_pcm_hw_params_set_format)(pcm.0, params, FLOAT))?;
        check((a.snd_pcm_hw_params_set_channels)(pcm.0, params, 2))?;
        check((a.snd_pcm_hw_params_set_rate_near)(pcm.0, params, &mut rate, null_mut()))?;
        if f64::from(rate) != wish.rate {
            return Err(Fault(format!("no va a {} Hz", wish.rate)));
        }
        check((a.snd_pcm_hw_params_set_period_size_near)(pcm.0, params, &mut period, null_mut()))?;
        let mut size = period * periods as c_ulong;
        check((a.snd_pcm_hw_params_set_buffer_size_near)(pcm.0, params, &mut size))?;
        check((a.snd_pcm_hw_params)(pcm.0, params))?;

        let mut soft = space((a.snd_pcm_sw_params_sizeof)());
        let soft = soft.as_mut_ptr().cast();
        check((a.snd_pcm_sw_params_current)(pcm.0, soft))?;
        // Empieza cuando está lleno. Al grabar se empieza a mano.
        check((a.snd_pcm_sw_params_set_start_threshold)(pcm.0, soft, if input { 1 } else { size }))?;
        check((a.snd_pcm_sw_params_set_avail_min)(pcm.0, soft, period))?;
        check((a.snd_pcm_sw_params)(pcm.0, soft))?;
        Ok((pcm, Format { channels: 2, period: period as usize }, size as usize))
    }
}

/// Lo que ha pasado al hablar con la tarjeta. De un corte se recupera, y dice que nada; si se ha ido, no.
fn mend(pcm: &Pcm, code: Frames) -> Result<Option<Frames>> {
    if code >= 0 {
        return Ok(Some(code));
    }
    // SAFETY: es un equipo abierto.
    check(unsafe { (alsa()?.snd_pcm_recover)(pcm.0, code as c_int, 1) })?;
    Ok(None)
}

/// Saca lo que haga `source` hasta que se ponga `stop`. Vuelve con un error si la tarjeta se pierde.
pub fn play(wish: &Wish, source: &mut dyn Source, stop: &AtomicBool) -> Result<()> {
    hurry();
    let mut periods = if wish.device.is_some() { LEAST } else { SHARED };
    while !stop.load(Relaxed) {
        if play_with(periods, wish, source, stop)? {
            periods = (periods + 1).min(MOST);
        }
    }
    Ok(())
}

/// Lo mismo, con esos periodos por delante, hasta el primer corte. Si lo ha habido.
fn play_with(periods: usize, wish: &Wish, source: &mut dyn Source, stop: &AtomicBool) -> Result<bool> {
    let (pcm, format, size) = open(false, wish, periods)?;
    let a = alsa()?;
    let mut out = vec![0.0f32; 2 * size];
    let mut written = 0;
    source.begin(format);
    while !stop.load(Relaxed) {
        // SAFETY: el equipo está abierto, y lo que se escribe es de los frames que se dicen.
        unsafe {
            let cut = |code: Frames| Ok(mend(&pcm, code)?.is_none() && periods < MOST && written as f64 > CALM * wish.rate);
            let avail = (a.snd_pcm_avail_update)(pcm.0);
            if avail < 0 {
                if cut(avail)? {
                    return Ok(true);
                }
                continue;
            }
            let frames = (avail as usize).min(size) / format.period * format.period;
            if frames == 0 {
                let code = (a.snd_pcm_wait)(pcm.0, LOST);
                if code == 0 {
                    return Err(Fault("la tarjeta no contesta".into()));
                }
                if cut(code.into())? {
                    return Ok(true);
                }
                // Hay complementos que avisan antes de tiempo: sin esto, se quedaría dando vueltas.
                if (a.snd_pcm_avail_update)(pcm.0) < format.period as Frames {
                    thread::sleep(Duration::from_secs_f64(format.period as f64 / wish.rate / 8.0));
                }
                continue;
            }
            let mut delay = 0;
            let heard = (a.snd_pcm_delay)(pcm.0, &mut delay) == 0 && delay > 0 && written > delay;
            source.fill(&mut out[..2 * frames], heard.then(|| ((written - delay) as f64, seconds())));
            let mut done = 0;
            while done < frames {
                let code = (a.snd_pcm_writei)(pcm.0, out.as_ptr().add(2 * done), (frames - done) as c_ulong);
                if code >= 0 {
                    done += code as usize;
                } else if cut(code)? {
                    return Ok(true);
                }
            }
            written += frames as Frames;
        }
    }
    Ok(false)
}

/// Recoge lo que entra hasta que nadie lo quiera; `begun`, cuando ya está abierto. Vuelve con un error si la tarjeta se pierde.
pub fn listen(wish: &Wish, into: &input::Source, begun: impl FnOnce()) -> Result<()> {
    hurry();
    let (pcm, format, _) = open(true, wish, MOST)?;
    let a = alsa()?;
    let mut data = vec![0.0f32; 2 * format.period];
    into.begin(wish.rate, format.period);
    // SAFETY: igual que en `play`, al revés.
    unsafe {
        check((a.snd_pcm_start)(pcm.0))?;
        begun();
        while !into.over() {
            let code = (a.snd_pcm_wait)(pcm.0, LOST);
            if code == 0 {
                return Err(Fault("la tarjeta no contesta".into()));
            }
            // Tras un corte hay que volver a ponerlo en marcha.
            let read = if mend(&pcm, code.into())?.is_some() { mend(&pcm, (a.snd_pcm_readi)(pcm.0, data.as_mut_ptr(), format.period as c_ulong))? } else { None };
            let Some(frames) = read else {
                check((a.snd_pcm_start)(pcm.0))?;
                continue;
            };
            let mut left = 0;
            (a.snd_pcm_delay)(pcm.0, &mut left);
            // El último de estos entró antes que lo que queda por leer.
            into.push(seconds() - left.max(0) as f64 / wish.rate, data[..2 * frames as usize].as_chunks::<2>().0.iter().copied());
        }
    }
    Ok(())
}

/// Avisa cuando se enchufa o se quita una tarjeta.
pub struct Watch(Arc<AtomicBool>);
impl Watch {
    pub fn new(changed: Arc<dyn Fn() + Send + Sync>) -> Result<Self> {
        let over = Arc::new(AtomicBool::new(false));
        let quit = over.clone();
        thread::spawn(move || {
            let mut before = devices(false);
            while !quit.load(Relaxed) {
                thread::sleep(LOOK);
                let now = devices(false);
                if now != before {
                    before = now;
                    changed();
                }
            }
        });
        Ok(Watch(over))
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        self.0.store(true, Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Counter { blocks: usize, stop: Arc<AtomicBool>, heard: Vec<(f64, f64)>, frames: usize, period: usize }
    impl Source for Counter {
        fn begin(&mut self, format: Format) {
            self.period = format.period;
        }
        fn fill(&mut self, out: &mut [f32], heard: Option<(f64, f64)>) {
            for f in out.as_chunks_mut::<2>().0 {
                let x = (self.frames as f32 * 0.05).sin() * 0.2;
                *f = [x, x];
                self.frames += 1;
            }
            self.heard.extend(heard);
            self.blocks += 1;
            if self.frames > 96000 {
                self.stop.store(true, Relaxed);
            }
        }
    }

    /// Con un servidor de sonido en marcha: `cargo test alsa -- --ignored`.
    #[test]
    #[ignore]
    fn suena_seguido_y_se_sabe_por_donde_va() {
        let rate = rate_of(None).unwrap();
        assert_eq!(rate, 48000.0);
        println!("salidas {:?}, entradas {:?}", devices(false), devices(true));
        let stop = Arc::new(AtomicBool::new(false));
        let mut c = Counter { blocks: 0, stop: stop.clone(), heard: Vec::new(), frames: 0, period: 0 };
        let from = seconds();
        play(&Wish { device: None, rate, period: None }, &mut c, &stop).unwrap();
        let took = seconds() - from;
        let late = c.frames as f64 / rate - c.heard.last().unwrap().0 / rate;
        println!("{} pedidos de {} en {took:.2} s, con {late:.3} s de retraso", c.blocks, c.period);
        assert!((1.8..2.4).contains(&took), "{took}");
        assert!(c.heard.len() > c.blocks / 2);
        // Lo que se oye va a su paso, y nunca por delante de lo que se ha dado.
        let (first, last) = (c.heard[c.heard.len() / 4], c.heard[c.heard.len() - 1]);
        let speed = (last.0 - first.0) / (last.1 - first.1);
        assert!((speed / rate - 1.0).abs() < 0.05, "{speed}");
        assert!(last.0 < c.frames as f64);
    }

    #[test]
    #[ignore]
    fn el_micro_da_lo_que_entra() {
        let (source, tap) = input::pipe();
        let wish = Wish { device: None, rate: 48000.0, period: None };
        let done = thread::spawn(move || listen(&wish, &source, || {}).map_err(|e| e.to_string()));
        let mut tap = tap;
        let (mut l, mut r) = ([0.0; 480], [0.0; 480]);
        let mut late = Vec::new();
        for _ in 0..150 {
            thread::sleep(Duration::from_millis(10));
            tap.begin(480, seconds());
            tap.read(&mut l, &mut r);
            late.push(tap.latency());
        }
        let ready = late.iter().filter(|x| **x > 0.0 && **x < 0.2).count();
        println!("a tiempo {ready} de 150, con {:.3} s", late[149]);
        assert!(ready > 75, "{late:?}");
        drop(tap);
        done.join().unwrap().unwrap();
    }
}
