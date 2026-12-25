//! El audio de Windows (WASAPI), en modo compartido y con el periodo más corto que dé el equipo: así las demás aplicaciones
//! siguen sonando.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{CloseHandle, HANDLE, PROPERTYKEY, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Threading::{AvSetMmThreadCharacteristicsW, CreateEventW, WaitForSingleObject};
use windows::core::{Interface, PCWSTR, Result, implement, w};

use super::input;

/// Lo que se espera al equipo antes de darlo por perdido, en milisegundos.
const LOST: u32 = 2000;
/// Un equipo que tarda esto o más en pedir da tiempo de sobra a llenar cada pedido: con uno por delante basta.
const SLOW: f64 = 0.008;

/// Lo que puede tardar en llenarse un pedido, sobre lo que dura, sin que peligre el siguiente.
const LATE: f64 = 0.7;
/// Los segundos sin apuros que hacen falta para volver a llevar uno: abrir una canción da un tropiezo, y no va a más.
const CALM: f64 = 20.0;

/// La hora, en segundos del reloj de Windows: el mismo de `performance.now()`.
pub fn seconds() -> f64 {
    let (mut now, mut per_second) = (0, 0);
    // SAFETY: solo escriben ahí.
    unsafe {
        let _ = QueryPerformanceCounter(&mut now);
        let _ = QueryPerformanceFrequency(&mut per_second);
    }
    now as f64 / per_second as f64
}

/// La prioridad del audio, para el hilo que la pida. Sin ella también suena.
pub fn hurry() {
    // SAFETY: solo cambia el hilo que llama.
    unsafe {
        let _ = AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0);
    }
}

/// Qué equipo, y cómo. Sin nombre, o si ya no está, el de Windows.
#[derive(Clone, Default)]
pub struct Wish {
    pub device: Option<String>,
    /// Frames por segundo. Si no son los del equipo, los cambia Windows.
    pub rate: f64,
    /// Lo que se quiere pedir de cada vez, en segundos. Sin nada, lo menos que se pueda.
    pub period: Option<f64>,
}

/// Lo que se sabe del equipo en marcha.
#[derive(Clone, Copy)]
pub struct Format {
    pub channels: usize,
    /// Lo que se pide de cada vez, en frames.
    pub period: usize,
}

/// Quien hace el sonido.
pub trait Source {
    fn begin(&mut self, format: Format);
    /// Llena `out`, intercalado. `heard`, los frames que han sonado desde `begin` y a qué hora, si el equipo lo sabe.
    fn fill(&mut self, out: &mut [f32], heard: Option<(f64, f64)>);
}

struct Event(HANDLE);
impl Event {
    fn new() -> Result<Self> {
        // SAFETY: se cierra al soltarlo.
        unsafe { CreateEventW(None, false, false, None) }.map(Event)
    }
    /// Si ha llegado a tiempo.
    fn wait(&self) -> bool {
        // SAFETY: sigue abierto.
        unsafe { WaitForSingleObject(self.0, LOST) == WAIT_OBJECT_0 }
    }
}
impl Drop for Event {
    fn drop(&mut self) {
        // SAFETY: es nuestro, y ya no lo usa nadie.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// Un formato que da el sistema, y que hay que devolver.
struct Mix(*mut WAVEFORMATEX);
impl Mix {
    fn of(client: &IAudioClient) -> Result<Self> {
        // SAFETY: lo que da es nuestro.
        unsafe { client.GetMixFormat() }.map(Mix)
    }
    fn rate(&self) -> f64 {
        // SAFETY: lo reservó `GetMixFormat`.
        f64::from(unsafe { (*self.0).nSamplesPerSec })
    }
    fn channels(&self) -> usize {
        // SAFETY: igual.
        usize::from(unsafe { (*self.0).nChannels })
    }
}
impl Drop for Mix {
    fn drop(&mut self) {
        // SAFETY: lo reservó `GetMixFormat`.
        unsafe { CoTaskMemFree(Some(self.0.cast())) };
    }
}

/// Estéreo de 32 bits en coma flotante, a esa frecuencia.
fn stereo(rate: f64) -> WAVEFORMATEX {
    const FLOAT: u16 = 3;
    let rate = rate as u32;
    WAVEFORMATEX { wFormatTag: FLOAT, nChannels: 2, nSamplesPerSec: rate, nAvgBytesPerSec: rate * 8, nBlockAlign: 8, wBitsPerSample: 32, cbSize: 0 }
}

fn enumerator() -> Result<IMMDeviceEnumerator> {
    // SAFETY: con COM ya iniciado en este hilo.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
    }
}

fn name_of(device: &IMMDevice) -> Result<String> {
    // SAFETY: llamadas a COM con lo que ellas mismas dan.
    unsafe { Ok(device.OpenPropertyStore(STGM_READ)?.GetValue(&PKEY_Device_FriendlyName)?.to_string()) }
}

fn all(flow: EDataFlow) -> Result<Vec<(String, IMMDevice)>> {
    // SAFETY: igual.
    unsafe {
        let list = enumerator()?.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
        (0..list.GetCount()?).map(|i| list.Item(i).and_then(|d| Ok((name_of(&d)?, d)))).collect()
    }
}

fn flow(input: bool) -> EDataFlow {
    if input { eCapture } else { eRender }
}

/// Los equipos que hay, por su nombre: el mismo que enseña un navegador.
pub fn devices(input: bool) -> Vec<String> {
    all(flow(input)).map_or_else(|_| Vec::new(), |d| d.into_iter().map(|(name, _)| name).collect())
}

fn find(input: bool, name: Option<&str>) -> Result<IMMDevice> {
    if let Some(name) = name
        && let Some((_, device)) = all(flow(input))?.into_iter().find(|(n, _)| n == name)
    {
        return Ok(device);
    }
    // SAFETY: llamada a COM.
    unsafe { enumerator()?.GetDefaultAudioEndpoint(flow(input), eConsole) }
}

/// Cuál es ese equipo ahora mismo: sin nombre, el que tenga puesto Windows.
pub fn id_of(input: bool, name: Option<&str>) -> Result<String> {
    // SAFETY: lo que da es nuestro, y hay que devolverlo.
    unsafe {
        let id = find(input, name)?.GetId()?;
        let text = id.to_string().unwrap_or_default();
        CoTaskMemFree(Some(id.0.cast()));
        Ok(text)
    }
}

/// La frecuencia de ese equipo.
pub fn rate_of(name: Option<&str>) -> Result<f64> {
    // SAFETY: llamada a COM.
    Ok(Mix::of(&unsafe { find(false, name)?.Activate(CLSCTX_ALL, None)? })?.rate())
}

/// Un equipo preparado: lo que falta es ponerlo en marcha.
struct Ready {
    client: IAudioClient,
    event: Event,
    format: Format,
}

fn open(input: bool, wish: &Wish) -> Result<Ready> {
    let device = find(input, wish.device.as_deref())?;
    let event = Event::new()?;
    // SAFETY: el formato es el que acaba de dar el propio equipo, o uno que Windows convierte.
    unsafe {
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        let mix = Mix::of(&client)?;
        let mut usual = 0;
        client.GetDevicePeriod(Some(&mut usual), None)?;
        if mix.rate() == wish.rate
            && let Ok(short) = client.cast::<IAudioClient3>()
        {
            let (mut normal, mut step, mut least, mut most) = (0, 0, 0, 0);
            short.GetSharedModeEnginePeriod(mix.0, &mut normal, &mut step, &mut least, &mut most)?;
            let asked = ((wish.period.unwrap_or(0.0) * wish.rate / f64::from(step.max(1))).ceil() as u32 * step).max(least);
            if asked <= most && short.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, asked, mix.0, None).is_ok() {
                client.SetEventHandle(event.0)?;
                return Ok(Ready { client, event, format: Format { channels: mix.channels(), period: asked as usize } });
            }
        }
        // Uno que ya se ha intentado preparar no vale para otra cosa.
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
        let period = wish.period.unwrap_or(0.0).max(usual as f64 / 1e7);
        let flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, (2.0 * period * 1e7) as i64, 0, &stereo(wish.rate), None)?;
        client.SetEventHandle(event.0)?;
        Ok(Ready { client, event, format: Format { channels: 2, period: (period * wish.rate).round() as usize } })
    }
}

/// Cuánto se lleva por delante: un periodo, o dos si va justo.
struct Margin {
    period: usize,
    rate: f64,
    /// Con periodos muy cortos, siempre dos: si no, a la mínima se oye un corte.
    short: bool,
    /// Hasta qué hora van dos porque una vez faltó poco.
    until: f64,
    now: f64,
}

impl Margin {
    fn new(period: usize, rate: f64) -> Self {
        Margin { period, rate, short: (period as f64) < SLOW * rate, until: 0.0, now: 0.0 }
    }
    /// En frames.
    fn ahead(&self) -> u32 {
        self.period as u32 * if self.short || self.now < self.until { 2 } else { 1 }
    }
    /// Lo que se ha tardado en llenar uno.
    fn took(&mut self, from: f64, to: f64) {
        self.now = to;
        if (to - from) * self.rate > LATE * self.period as f64 {
            self.until = to + CALM;
        }
    }
}

/// Saca lo que haga `source` hasta que se ponga `stop`. Vuelve con un error si el equipo se pierde.
pub fn play(wish: &Wish, source: &mut dyn Source, stop: &AtomicBool) -> Result<()> {
    hurry();
    let Ready { client, event, format } = open(false, wish)?;
    // SAFETY: el búfer que da `GetBuffer` es de los frames que se le piden, y en modo compartido las muestras son siempre de 32 bits
    // en coma flotante. Lo demás son llamadas a COM con lo que ellas mismas dan.
    unsafe {
        let render: IAudioRenderClient = client.GetService()?;
        let clock: IAudioClock = client.GetService()?;
        let size = client.GetBufferSize()?;
        let per_second = clock.GetFrequency()? as f64;
        // Con periodos muy cortos, dos por delante: si no, a la mínima se oye un corte.
        let mut margin = Margin::new(format.period, wish.rate);
        source.begin(format);
        let mut first = true;
        while !stop.load(Relaxed) {
            if !first && !event.wait() {
                return Err(AUDCLNT_E_DEVICE_INVALIDATED.into());
            }
            let frames = margin.ahead().min(size).saturating_sub(client.GetCurrentPadding()?);
            if frames > 0 {
                let (mut at, mut when) = (0, 0);
                let heard = clock.GetPosition(&mut at, Some(&mut when)).is_ok() && at > 0;
                let out = std::slice::from_raw_parts_mut(render.GetBuffer(frames)?.cast::<f32>(), frames as usize * format.channels);
                let began = seconds();
                source.fill(out, heard.then(|| (at as f64 / per_second * wish.rate, when as f64 / 1e7)));
                render.ReleaseBuffer(frames, 0)?;
                margin.took(began, seconds());
            }
            if first {
                client.Start()?;
                first = false;
            }
        }
        client.Stop()
    }
}

/// Recoge lo que entra hasta que nadie lo quiera; `begun`, cuando ya está abierto. Vuelve con un error si el equipo se pierde.
pub fn listen(wish: &Wish, into: &input::Source, begun: impl FnOnce()) -> Result<()> {
    hurry();
    let Ready { client, event, format } = open(true, wish)?;
    // SAFETY: igual que en `play`, al revés.
    unsafe {
        let capture: IAudioCaptureClient = client.GetService()?;
        into.begin(wish.rate, format.period);
        client.Start()?;
        begun();
        while !into.over() {
            if !event.wait() {
                return Err(AUDCLNT_E_DEVICE_INVALIDATED.into());
            }
            while capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags, mut at) = (std::ptr::null_mut(), 0, 0, 0);
                capture.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut at))?;
                // Cuándo entró el primero, en unidades de 100 ns. Hay controladores que no lo saben: entonces, ahora.
                let lasts = f64::from(frames) / wish.rate;
                let known = flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 == 0 && at > 0;
                let heard = if known { at as f64 / 1e7 + lasts } else { seconds() };
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                let samples = std::slice::from_raw_parts(data.cast::<f32>(), frames as usize * format.channels);
                // Un micro mono suena igual en los dos lados.
                into.push(heard, samples.chunks_exact(format.channels).map(|f| if silent { [0.0; 2] } else { [f[0], *f.get(1).unwrap_or(&f[0])] }));
                capture.ReleaseBuffer(frames)?;
            }
        }
        client.Stop()
    }
}

/// Avisa cuando cambian los equipos: el de Windows es ahora otro, o ha aparecido o se ha ido uno.
pub struct Watch(IMMDeviceEnumerator, IMMNotificationClient);
// SAFETY: estos objetos de Windows se pueden usar desde cualquier hilo.
unsafe impl Send for Watch {}

#[implement(IMMNotificationClient)]
struct Watcher(Arc<dyn Fn() + Send + Sync>);

impl Watch {
    pub fn new(changed: Arc<dyn Fn() + Send + Sync>) -> Result<Self> {
        let (all, client) = (enumerator()?, IMMNotificationClient::from(Watcher(changed)));
        // SAFETY: se quita al soltarlo.
        unsafe { all.RegisterEndpointNotificationCallback(&client)? };
        Ok(Watch(all, client))
    }
}
impl Drop for Watch {
    fn drop(&mut self) {
        // SAFETY: es el que se puso.
        let _ = unsafe { self.0.UnregisterEndpointNotificationCallback(&self.1) };
    }
}

impl IMMNotificationClient_Impl for Watcher_Impl {
    fn OnDeviceStateChanged(&self, _: &PCWSTR, _: DEVICE_STATE) -> Result<()> {
        (self.0)();
        Ok(())
    }
    fn OnDefaultDeviceChanged(&self, _: EDataFlow, role: ERole, _: &PCWSTR) -> Result<()> {
        if role == eConsole {
            (self.0)();
        }
        Ok(())
    }
    fn OnDeviceAdded(&self, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn OnDeviceRemoved(&self, _: &PCWSTR) -> Result<()> {
        Ok(())
    }
    fn OnPropertyValueChanged(&self, _: &PCWSTR, _: &PROPERTYKEY) -> Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn si_va_justo_se_lleva_mas_por_delante_hasta_que_se_calma() {
        let mut m = Margin::new(480, 48000.0);
        m.took(1.0, 1.005);
        assert_eq!(m.ahead(), 480);
        m.took(2.0, 2.008);
        assert_eq!(m.ahead(), 960);
        m.took(2.0 + CALM / 2.0, 2.001 + CALM / 2.0);
        assert_eq!(m.ahead(), 960);
        m.took(2.1 + CALM, 2.101 + CALM);
        assert_eq!(m.ahead(), 480);
        // Con periodos de 3 ms, siempre dos.
        assert_eq!(Margin::new(144, 48000.0).ahead(), 288);
    }
}
