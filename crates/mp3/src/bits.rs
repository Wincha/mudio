/// Bits seguidos, el más alto primero.
#[derive(Default)]
pub struct Bits {
    pub bytes: Vec<u8>,
    held: u64,
    count: u32,
}

impl Bits {
    pub fn put(&mut self, value: u32, bits: u32) {
        debug_assert!(bits == 32 || value < 1 << bits, "{value} no cabe en {bits}");
        self.held = self.held << bits | value as u64;
        self.count += bits;
        while self.count >= 8 {
            self.count -= 8;
            self.bytes.push((self.held >> self.count) as u8);
        }
    }

    pub fn len(&self) -> usize {
        self.bytes.len() * 8 + self.count as usize
    }

    /// Rellena con ceros hasta el byte siguiente.
    pub fn close(&mut self) {
        if self.count > 0 {
            self.put(0, 8 - self.count);
        }
    }
}
