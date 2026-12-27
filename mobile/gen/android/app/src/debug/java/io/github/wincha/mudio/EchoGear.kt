package io.github.wincha.mudio

import android.media.midi.MidiDeviceService
import android.media.midi.MidiReceiver

/** Lo que recibe, lo devuelve: así se prueba el MIDI en un emulador, donde no se puede enchufar nada. Los equipos los da la propia ventana (Web MIDI). */
class EchoGear : MidiDeviceService() {
  override fun onGetInputPortReceivers(): Array<MidiReceiver> = arrayOf(object : MidiReceiver() {
    override fun onSend(bytes: ByteArray, offset: Int, count: Int, timestamp: Long) = outputPortReceivers[0].send(bytes, offset, count, if (timestamp > 0) timestamp else System.nanoTime())
  })
}
