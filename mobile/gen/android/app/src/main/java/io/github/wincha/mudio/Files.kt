package io.github.wincha.mudio

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

@InvokeArg
class PickArgs {
  var save: Boolean = false
  var name: String? = null
}

@InvokeArg
class ShareArgs {
  lateinit var path: String
  lateinit var kind: String
}

@InvokeArg
class PathArgs {
  lateinit var path: String
  var write: Boolean = false
}

/**
 * Los archivos del usuario, con el selector de Android. Lo que se elige es una dirección (`content://…`), y es Android quien
 * decide lo que se puede abrir. Lo de dentro de una carpeta va detrás de la suya, con los nombres separados por barras.
 */
@TauriPlugin
class Files(private val activity: Activity) : Plugin(activity) {
  private val resolver = activity.contentResolver
  /** Fuera del hilo de la pantalla: una carpeta en la nube puede tardar. */
  private val work = Executors.newCachedThreadPool()
  /** El documento de cada ruta que ya se ha visto. */
  private val seen = ConcurrentHashMap<String, String>()

  private var page: WebView? = null
  /** Lo que ha mandado abrir el sistema antes de que la página estuviera lista. */
  private var waiting: Uri? = null
  private var ready = false

  override fun load(webView: WebView) {
    page = webView
    onNewIntent(activity.intent)
  }

  override fun onNewIntent(intent: Intent) {
    if (intent.action != Intent.ACTION_VIEW) return
    waiting = intent.data
    // Al girar o volver, Android entrega otra vez el mismo.
    intent.action = Intent.ACTION_MAIN
    if (ready) openWaiting()
  }

  @Command
  fun ready(invoke: Invoke) {
    ready = true
    openWaiting()
    invoke.resolve()
  }

  private fun openWaiting() {
    val uri = waiting ?: return
    waiting = null
    work.execute {
      val picked = JSObject().put("path", uri.toString()).put("name", try { nameOf(uri) } catch (_: Exception) { uri.lastPathSegment ?: "" })
      activity.runOnUiThread { page?.evaluateJavascript("dispatchEvent(new CustomEvent('desktop-open', { detail: $picked }))", null) }
    }
  }

  @Command
  fun file(invoke: Invoke) {
    val args = invoke.parseArgs(PickArgs::class.java)
    // Android no conoce las extensiones de mudio: se enseña todo, y es la página quien mira lo que le llega.
    val intent = Intent(if (args.save) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      .setType(if (args.save) "application/octet-stream" else "*/*")
    args.name?.let { intent.putExtra(Intent.EXTRA_TITLE, it) }
    startActivityForResult(invoke, intent, "picked")
  }

  @Command
  fun folder(invoke: Invoke) = startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "picked")

  @ActivityCallback
  fun picked(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) return invoke.resolve(JSObject())
    answer(invoke) {
      // Para poder abrirlo también otro día. Hay sitios que no lo dan: vale para ahora.
      for (flag in listOf(Intent.FLAG_GRANT_READ_URI_PERMISSION, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)) {
        try { resolver.takePersistableUriPermission(uri, flag) } catch (_: SecurityException) {}
      }
      JSObject().put("path", uri.toString()).put("name", nameOf(document(uri.toString())))
    }
  }

  /** El archivo abierto, como número: lo lee o lo escribe Rust, sin pasar los bytes por aquí. */
  @Command
  fun open(invoke: Invoke) {
    val args = invoke.parseArgs(PathArgs::class.java)
    answer(invoke) {
      val file = resolver.openFileDescriptor(document(args.path), if (args.write) "wt" else "r") ?: throw FileNotFoundException(args.path)
      JSObject().put("fd", file.detachFd())
    }
  }

  /** Un archivo nuevo en las descargas. Si el nombre está cogido, Android le pone un número. */
  @Command
  fun download(invoke: Invoke) {
    val name = invoke.parseArgs(PathArgs::class.java).path
    answer(invoke) {
      val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
        resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply {
          put(MediaStore.Downloads.DISPLAY_NAME, name)
          put(MediaStore.Downloads.MIME_TYPE, type ?: "application/octet-stream")
        })
      } else {
        // Antes de Android 10 hacía falta permiso para las descargas de todos: va a la carpeta de la aplicación.
        FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name))
      }
      JSObject().put("path", (uri ?: throw FileNotFoundException(name)).toString())
    }
  }

  /** Pasar a otra aplicación un archivo que Rust ha dejado en la carpeta de compartir. */
  @Command
  fun share(invoke: Invoke) {
    val args = invoke.parseArgs(ShareArgs::class.java)
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(args.path))
    val intent = Intent(Intent.ACTION_SEND).setType(args.kind.ifEmpty { "application/octet-stream" }).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    activity.startActivity(Intent.createChooser(intent, null))
    invoke.resolve()
  }

  @Command
  fun remove(invoke: Invoke) {
    val args = invoke.parseArgs(PathArgs::class.java)
    answer(invoke) {
      DocumentsContract.deleteDocument(resolver, document(args.path))
      JSObject()
    }
  }

  @Command
  fun list(invoke: Invoke) {
    val args = invoke.parseArgs(PathArgs::class.java)
    answer(invoke) {
      val entries = JSArray()
      children(args.path) { name, folder -> entries.put(JSObject().put("name", name).put("folder", folder)) }
      JSObject().put("entries", entries)
    }
  }

  private fun answer(invoke: Invoke, make: () -> JSObject) = work.execute {
    try { invoke.resolve(make()) } catch (e: Exception) { invoke.reject(e.message ?: e.toString()) }
  }

  /** La carpeta elegida y los nombres de dentro. De un archivo suelto, solo él. */
  private fun split(path: String): Pair<Uri, List<String>> {
    require(path.startsWith("content://"))
    val parts = path.split("/")
    // content: / / autoridad / tree / carpeta / nombres…
    if (parts.getOrNull(3) != "tree" || parts.size < 5) return Uri.parse(path) to emptyList()
    return Uri.parse(parts.take(5).joinToString("/")) to parts.drop(5)
  }

  private fun document(path: String): Uri {
    val (root, names) = split(path)
    if (!DocumentsContract.isTreeUri(root)) return root
    var id = DocumentsContract.getTreeDocumentId(root)
    var at = root.toString()
    for (name in names) {
      val next = "$at/$name"
      if (!seen.containsKey(next)) children(at) { _, _ -> }
      id = seen[next] ?: throw FileNotFoundException(next)
      at = next
    }
    return DocumentsContract.buildDocumentUriUsingTree(root, id)
  }

  private fun children(path: String, each: (name: String, folder: Boolean) -> Unit) {
    val folder = document(path)
    val inside = DocumentsContract.buildChildDocumentsUriUsingTree(folder, DocumentsContract.getDocumentId(folder))
    val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
    val rows = resolver.query(inside, columns, null, null, null) ?: throw FileNotFoundException(path)
    rows.use {
      while (it.moveToNext()) {
        val name = it.getString(1) ?: continue
        seen["$path/$name"] = it.getString(0)
        each(name, it.getString(2) == Document.MIME_TYPE_DIR)
      }
    }
  }

  private fun nameOf(document: Uri): String =
    resolver.query(document, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
      ?: document.lastPathSegment ?: ""
}
