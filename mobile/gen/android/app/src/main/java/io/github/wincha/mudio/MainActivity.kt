package io.github.wincha.mudio

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    // La página, entre las barras del sistema: sin esto, sus botones quedarían debajo. El teclado también le quita sitio.
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundResource(R.color.bars)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val taken = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  /** «Atrás» cierra lo que haya abierto en la página. Si no hay nada, mudio se queda detrás, sonando: no se cierra. */
  override fun onWebViewCreate(webView: WebView) {
    onBackPressedDispatcher.addCallback(this) {
      webView.evaluateJavascript("dispatchEvent(new Event('desktop-back', { cancelable: true }))") { free -> if (free != "false") moveTaskToBack(true) }
    }
  }
}
