//! Cuatro valores a la vez, con las instrucciones de cada procesador: WebAssembly, Intel y AMD, y ARM. Sale lo mismo en todos, y lo
//! mismo que de uno en uno: son las mismas cuentas en el mismo orden.

use std::ops::{Add, Div, Mul, Sub};

#[cfg(target_arch = "wasm32")]
use wasm as imp;
#[cfg(target_arch = "x86_64")]
use x86 as imp;
#[cfg(target_arch = "aarch64")]
use arm as imp;
#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64", target_arch = "aarch64")))]
use plain as imp;

/// Cuatro muestras.
#[derive(Clone, Copy)]
pub struct F4(imp::F);
/// Cuatro fases: una vuelta es todo el recorrido de `u32`.
#[derive(Clone, Copy)]
pub struct U4(imp::U);

impl F4 {
    #[inline(always)]
    pub fn splat(x: f32) -> Self {
        F4(imp::splat(x))
    }
    #[inline(always)]
    pub fn new(x: [f32; 4]) -> Self {
        F4(imp::load(&x))
    }
    #[inline(always)]
    pub fn load(from: &[f32; 4]) -> Self {
        F4(imp::load(from))
    }
    #[inline(always)]
    pub fn store(self, to: &mut [f32; 4]) {
        imp::store(self.0, to);
    }
    /// Los dos lados de una muestra; los otros dos sitios, a cero.
    #[inline(always)]
    pub fn pair(l: f32, r: f32) -> Self {
        F4(imp::pair(l, r))
    }
    #[inline(always)]
    pub fn sides(self) -> (f32, f32) {
        imp::sides(self.0)
    }
    #[inline(always)]
    pub fn sqrt(self) -> Self {
        F4(imp::sqrt(self.0))
    }
    /// De una fila por muestra a una columna por muestra.
    #[inline(always)]
    pub fn turn(rows: [F4; 4]) -> [F4; 4] {
        imp::turn(rows.map(|r| r.0)).map(F4)
    }
}
impl Add for F4 {
    type Output = F4;
    #[inline(always)]
    fn add(self, other: F4) -> F4 {
        F4(imp::add(self.0, other.0))
    }
}
impl Sub for F4 {
    type Output = F4;
    #[inline(always)]
    fn sub(self, other: F4) -> F4 {
        F4(imp::sub(self.0, other.0))
    }
}
impl Mul for F4 {
    type Output = F4;
    #[inline(always)]
    fn mul(self, other: F4) -> F4 {
        F4(imp::mul(self.0, other.0))
    }
}

impl Div for F4 {
    type Output = F4;
    #[inline(always)]
    fn div(self, other: F4) -> F4 {
        F4(imp::div(self.0, other.0))
    }
}

impl U4 {
    #[inline(always)]
    pub fn splat(x: u32) -> Self {
        U4(imp::load_u(&[x; 4]))
    }
    /// Cuatro fases seguidas, cada `step`.
    #[inline(always)]
    pub fn from(at: u32, step: u32) -> Self {
        U4(imp::load_u(&[at, at.wrapping_add(step), at.wrapping_add(step.wrapping_mul(2)), at.wrapping_add(step.wrapping_mul(3))]))
    }
    #[inline(always)]
    pub fn load(from: &[u32; 4]) -> Self {
        U4(imp::load_u(from))
    }
    #[inline(always)]
    pub fn add(self, other: U4) -> U4 {
        U4(imp::add_u(self.0, other.0))
    }
    #[inline(always)]
    pub fn shl(self, by: u32) -> U4 {
        U4(imp::shl(self.0, by))
    }
    #[inline(always)]
    pub fn shr(self, by: u32) -> U4 {
        U4(imp::shr(self.0, by))
    }
    #[inline(always)]
    pub fn array(self) -> [u32; 4] {
        imp::array(self.0)
    }
    /// El mismo número, con coma, redondeado al más cercano.
    #[inline(always)]
    pub fn float(self) -> F4 {
        F4(imp::float(self.0))
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::arch::wasm32::*;
    pub type F = v128;
    pub type U = v128;
    #[inline(always)]
    pub fn splat(x: f32) -> F {
        f32x4_splat(x)
    }
    #[inline(always)]
    pub fn load(from: &[f32; 4]) -> F {
        // SAFETY: son cuatro, y esta carga no pide que estén alineados. Igual en las demás.
        unsafe { v128_load(from.as_ptr().cast()) }
    }
    #[inline(always)]
    pub fn store(x: F, to: &mut [f32; 4]) {
        unsafe { v128_store(to.as_mut_ptr().cast(), x) }
    }
    #[inline(always)]
    pub fn pair(l: f32, r: f32) -> F {
        f32x4(l, r, 0.0, 0.0)
    }
    #[inline(always)]
    pub fn sides(x: F) -> (f32, f32) {
        (f32x4_extract_lane::<0>(x), f32x4_extract_lane::<1>(x))
    }
    #[inline(always)]
    pub fn turn([r0, r1, r2, r3]: [F; 4]) -> [F; 4] {
        let (x, y) = (i32x4_shuffle::<0, 4, 1, 5>(r0, r1), i32x4_shuffle::<0, 4, 1, 5>(r2, r3));
        let (z, w) = (i32x4_shuffle::<2, 6, 3, 7>(r0, r1), i32x4_shuffle::<2, 6, 3, 7>(r2, r3));
        [i64x2_shuffle::<0, 2>(x, y), i64x2_shuffle::<1, 3>(x, y), i64x2_shuffle::<0, 2>(z, w), i64x2_shuffle::<1, 3>(z, w)]
    }
    #[inline(always)]
    pub fn add(a: F, b: F) -> F {
        f32x4_add(a, b)
    }
    #[inline(always)]
    pub fn sub(a: F, b: F) -> F {
        f32x4_sub(a, b)
    }
    #[inline(always)]
    pub fn mul(a: F, b: F) -> F {
        f32x4_mul(a, b)
    }
    #[inline(always)]
    pub fn div(a: F, b: F) -> F {
        f32x4_div(a, b)
    }
    #[inline(always)]
    pub fn sqrt(x: F) -> F {
        f32x4_sqrt(x)
    }
    #[inline(always)]
    pub fn load_u(from: &[u32; 4]) -> U {
        unsafe { v128_load(from.as_ptr().cast()) }
    }
    #[inline(always)]
    pub fn add_u(a: U, b: U) -> U {
        i32x4_add(a, b)
    }
    #[inline(always)]
    pub fn shl(x: U, by: u32) -> U {
        i32x4_shl(x, by)
    }
    #[inline(always)]
    pub fn shr(x: U, by: u32) -> U {
        u32x4_shr(x, by)
    }
    #[inline(always)]
    pub fn array(x: U) -> [u32; 4] {
        [u32x4_extract_lane::<0>(x), u32x4_extract_lane::<1>(x), u32x4_extract_lane::<2>(x), u32x4_extract_lane::<3>(x)]
    }
    #[inline(always)]
    pub fn float(x: U) -> F {
        f32x4_convert_u32x4(x)
    }
}

/// SSE2, que lo tiene todo Intel y AMD de 64 bits.
#[cfg(target_arch = "x86_64")]
mod x86 {
    use std::arch::x86_64::*;
    pub type F = __m128;
    pub type U = __m128i;
    // SAFETY, en todas: SSE2 está siempre en x86_64, y ninguna carga pide que los datos estén alineados.
    #[inline(always)]
    pub fn splat(x: f32) -> F {
        unsafe { _mm_set1_ps(x) }
    }
    #[inline(always)]
    pub fn load(from: &[f32; 4]) -> F {
        unsafe { _mm_loadu_ps(from.as_ptr()) }
    }
    #[inline(always)]
    pub fn store(x: F, to: &mut [f32; 4]) {
        unsafe { _mm_storeu_ps(to.as_mut_ptr(), x) }
    }
    #[inline(always)]
    pub fn pair(l: f32, r: f32) -> F {
        unsafe { _mm_setr_ps(l, r, 0.0, 0.0) }
    }
    #[inline(always)]
    pub fn sides(x: F) -> (f32, f32) {
        unsafe { (_mm_cvtss_f32(x), _mm_cvtss_f32(_mm_shuffle_ps::<0b01>(x, x))) }
    }
    #[inline(always)]
    pub fn turn([r0, r1, r2, r3]: [F; 4]) -> [F; 4] {
        unsafe {
            let (x, y) = (_mm_unpacklo_ps(r0, r1), _mm_unpacklo_ps(r2, r3));
            let (z, w) = (_mm_unpackhi_ps(r0, r1), _mm_unpackhi_ps(r2, r3));
            [_mm_movelh_ps(x, y), _mm_movehl_ps(y, x), _mm_movelh_ps(z, w), _mm_movehl_ps(w, z)]
        }
    }
    #[inline(always)]
    pub fn add(a: F, b: F) -> F {
        unsafe { _mm_add_ps(a, b) }
    }
    #[inline(always)]
    pub fn sub(a: F, b: F) -> F {
        unsafe { _mm_sub_ps(a, b) }
    }
    #[inline(always)]
    pub fn mul(a: F, b: F) -> F {
        unsafe { _mm_mul_ps(a, b) }
    }
    #[inline(always)]
    pub fn div(a: F, b: F) -> F {
        unsafe { _mm_div_ps(a, b) }
    }
    #[inline(always)]
    pub fn sqrt(x: F) -> F {
        unsafe { _mm_sqrt_ps(x) }
    }
    #[inline(always)]
    pub fn load_u(from: &[u32; 4]) -> U {
        unsafe { _mm_loadu_si128(from.as_ptr().cast()) }
    }
    #[inline(always)]
    pub fn add_u(a: U, b: U) -> U {
        unsafe { _mm_add_epi32(a, b) }
    }
    #[inline(always)]
    pub fn shl(x: U, by: u32) -> U {
        unsafe { _mm_sll_epi32(x, _mm_cvtsi32_si128(by as i32)) }
    }
    #[inline(always)]
    pub fn shr(x: U, by: u32) -> U {
        unsafe { _mm_srl_epi32(x, _mm_cvtsi32_si128(by as i32)) }
    }
    #[inline(always)]
    pub fn array(x: U) -> [u32; 4] {
        let mut out = [0; 4];
        unsafe { _mm_storeu_si128(out.as_mut_ptr().cast(), x) };
        out
    }
    /// Solo sabe con signo: por mitades, que son exactas, y se redondea una vez al sumarlas.
    #[inline(always)]
    pub fn float(x: U) -> F {
        unsafe {
            let high = _mm_cvtepi32_ps(_mm_srli_epi32::<16>(x));
            let low = _mm_cvtepi32_ps(_mm_and_si128(x, _mm_set1_epi32(0xffff)));
            _mm_add_ps(_mm_mul_ps(high, _mm_set1_ps(65536.0)), low)
        }
    }
}

/// NEON, que lo tiene todo ARM de 64 bits.
#[cfg(target_arch = "aarch64")]
mod arm {
    use std::arch::aarch64::*;
    pub type F = float32x4_t;
    pub type U = uint32x4_t;
    // SAFETY, en todas: NEON está siempre en aarch64, y ninguna carga pide que los datos estén alineados.
    #[inline(always)]
    pub fn splat(x: f32) -> F {
        unsafe { vdupq_n_f32(x) }
    }
    #[inline(always)]
    pub fn load(from: &[f32; 4]) -> F {
        unsafe { vld1q_f32(from.as_ptr()) }
    }
    #[inline(always)]
    pub fn store(x: F, to: &mut [f32; 4]) {
        unsafe { vst1q_f32(to.as_mut_ptr(), x) }
    }
    #[inline(always)]
    pub fn pair(l: f32, r: f32) -> F {
        load(&[l, r, 0.0, 0.0])
    }
    #[inline(always)]
    pub fn sides(x: F) -> (f32, f32) {
        unsafe { (vgetq_lane_f32::<0>(x), vgetq_lane_f32::<1>(x)) }
    }
    #[inline(always)]
    pub fn turn([r0, r1, r2, r3]: [F; 4]) -> [F; 4] {
        unsafe {
            let (x, y) = (vreinterpretq_f64_f32(vzip1q_f32(r0, r1)), vreinterpretq_f64_f32(vzip1q_f32(r2, r3)));
            let (z, w) = (vreinterpretq_f64_f32(vzip2q_f32(r0, r1)), vreinterpretq_f64_f32(vzip2q_f32(r2, r3)));
            [vzip1q_f64(x, y), vzip2q_f64(x, y), vzip1q_f64(z, w), vzip2q_f64(z, w)].map(|c| vreinterpretq_f32_f64(c))
        }
    }
    #[inline(always)]
    pub fn add(a: F, b: F) -> F {
        unsafe { vaddq_f32(a, b) }
    }
    #[inline(always)]
    pub fn sub(a: F, b: F) -> F {
        unsafe { vsubq_f32(a, b) }
    }
    #[inline(always)]
    pub fn mul(a: F, b: F) -> F {
        unsafe { vmulq_f32(a, b) }
    }
    #[inline(always)]
    pub fn div(a: F, b: F) -> F {
        unsafe { vdivq_f32(a, b) }
    }
    #[inline(always)]
    pub fn sqrt(x: F) -> F {
        unsafe { vsqrtq_f32(x) }
    }
    #[inline(always)]
    pub fn load_u(from: &[u32; 4]) -> U {
        unsafe { vld1q_u32(from.as_ptr()) }
    }
    #[inline(always)]
    pub fn add_u(a: U, b: U) -> U {
        unsafe { vaddq_u32(a, b) }
    }
    #[inline(always)]
    pub fn shl(x: U, by: u32) -> U {
        unsafe { vshlq_u32(x, vdupq_n_s32(by as i32)) }
    }
    #[inline(always)]
    pub fn shr(x: U, by: u32) -> U {
        unsafe { vshlq_u32(x, vdupq_n_s32(-(by as i32))) }
    }
    #[inline(always)]
    pub fn array(x: U) -> [u32; 4] {
        let mut out = [0; 4];
        unsafe { vst1q_u32(out.as_mut_ptr(), x) };
        out
    }
    #[inline(always)]
    pub fn float(x: U) -> F {
        unsafe { vcvtq_f32_u32(x) }
    }
}

/// De uno en uno: donde no haya nada mejor, y para comprobar los demás.
#[allow(dead_code)]
mod plain {
    use std::array::from_fn;
    pub type F = [f32; 4];
    pub type U = [u32; 4];
    pub fn splat(x: f32) -> F {
        [x; 4]
    }
    pub fn load(from: &[f32; 4]) -> F {
        *from
    }
    pub fn store(x: F, to: &mut [f32; 4]) {
        *to = x;
    }
    pub fn pair(l: f32, r: f32) -> F {
        [l, r, 0.0, 0.0]
    }
    pub fn sides(x: F) -> (f32, f32) {
        (x[0], x[1])
    }
    pub fn turn(rows: [F; 4]) -> [F; 4] {
        from_fn(|c| from_fn(|r| rows[r][c]))
    }
    pub fn add(a: F, b: F) -> F {
        from_fn(|i| a[i] + b[i])
    }
    pub fn sub(a: F, b: F) -> F {
        from_fn(|i| a[i] - b[i])
    }
    pub fn mul(a: F, b: F) -> F {
        from_fn(|i| a[i] * b[i])
    }
    pub fn div(a: F, b: F) -> F {
        from_fn(|i| a[i] / b[i])
    }
    pub fn sqrt(x: F) -> F {
        x.map(f32::sqrt)
    }
    pub fn load_u(from: &[u32; 4]) -> U {
        *from
    }
    pub fn add_u(a: U, b: U) -> U {
        from_fn(|i| a[i].wrapping_add(b[i]))
    }
    pub fn shl(x: U, by: u32) -> U {
        x.map(|x| x << by)
    }
    pub fn shr(x: U, by: u32) -> U {
        x.map(|x| x >> by)
    }
    pub fn array(x: U) -> [u32; 4] {
        x
    }
    pub fn float(x: U) -> F {
        x.map(|x| x as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn out(x: F4) -> [f32; 4] {
        let mut to = [0.0; 4];
        x.store(&mut to);
        to
    }

    /// Lo de este procesador y lo de uno en uno, igual hasta el último bit.
    #[test]
    fn it_gives_the_same_as_one_by_one() {
        let mut seed = 1u32;
        let mut next = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            seed
        };
        for _ in 0..10_000 {
            let u: [[u32; 4]; 2] = std::array::from_fn(|_| std::array::from_fn(|_| next()));
            let f = u.map(|x| x.map(|x| x as i32 as f32 * 1.37e-9));
            let (a, b) = (F4::load(&f[0]), F4::load(&f[1]));
            assert_eq!(out(a + b), plain::add(f[0], f[1]));
            assert_eq!(out(a - b), plain::sub(f[0], f[1]));
            assert_eq!(out(a * b), plain::mul(f[0], f[1]));
            assert_eq!(out(a / b), plain::div(f[0], f[1]));
            assert_eq!(out((a * a).sqrt()), plain::sqrt(plain::mul(f[0], f[0])));
            assert_eq!(out(F4::pair(f[0][0], f[0][1])), plain::pair(f[0][0], f[0][1]));
            assert_eq!(a.sides(), plain::sides(f[0]));
            let (x, y) = (U4::load(&u[0]), U4::load(&u[1]));
            let by = 1 + u[0][0] % 31;
            assert_eq!(x.add(y).array(), plain::add_u(u[0], u[1]));
            assert_eq!(x.shl(by).array(), plain::shl(u[0], by));
            assert_eq!(x.shr(by).array(), plain::shr(u[0], by));
            assert_eq!(out(x.float()), plain::float(u[0]));
            assert_eq!(out(x.shr(by).float()), plain::float(plain::shr(u[0], by)));
        }
        let rows = [[0.0, 1.0, 2.0, 3.0], [4.0, 5.0, 6.0, 7.0], [8.0, 9.0, 10.0, 11.0], [12.0, 13.0, 14.0, 15.0]];
        assert_eq!(F4::turn(rows.map(F4::new)).map(out), plain::turn(rows));
        assert_eq!(U4::from(u32::MAX - 5, 4).array(), [u32::MAX - 5, u32::MAX - 1, 2, 6]);
    }
}
