# Hacer un tema
> Making a theme

[← mudio](../README.md)

En Configuración › Aspecto, exporta el tema que más se parezca a lo que buscas. Es un ZIP: descomprímelo, edita `theme.json`, vuelve a comprimir los archivos (no la carpeta) e impórtalo. Uno con el mismo nombre sustituye al anterior.
> In Settings › Appearance, export the theme closest to what you want. It's a ZIP: unzip it, edit `theme.json`, zip the files again (not the folder) and import it. A theme with the same name replaces the old one.

| Dato | Valores |
|---|---|
| `name` | El nombre que se verá en la lista |
| `scheme` | `dark` o `light` |
| `colors` | Los colores de la interfaz, siempre como `#rrggbb` |
| `channels`, `patterns` | Cinco colores para los canales y los patrones que no tengan uno propio |
| `steps` | Forma de los pasos: `pills`, `dots` o `bars` |
| `radius`, `controlRadius` | Esquinas de las ventanas y de los controles, de 0 a 32 píxeles |
| `font` | `outfit`, `archivo`, `barlow` o `system` |
| `images` | Imágenes, si las hay |

> | Field | Values |
> |---|---|
> | `name` | Name shown in the list |
> | `scheme` | `dark` or `light` |
> | `colors` | Interface colors, always as `#rrggbb` |
> | `channels`, `patterns` | Five colors for channels and patterns without their own |
> | `steps` | Step shape: `pills`, `dots` or `bars` |
> | `radius`, `controlRadius` | Corner radius of windows and controls, 0 to 32 pixels |
> | `font` | `outfit`, `archivo`, `barlow` or `system` |
> | `images` | Images, if any |

Las imágenes pueden ser PNG, JPEG, GIF o WebP, de hasta 10 MB, y van dentro del ZIP:
> Images can be PNG, JPEG, GIF or WebP, up to 10 MB, inside the ZIP:

```json
"images": {
  "background": { "file": "images/fondo.jpg", "fit": "cover" },
  "panel": { "file": "images/madera.png", "fit": "tile" }
}
```

- **Sitios:** `background` (fondo), `bar` (barra de arriba), `panel` (ventanas), `step` y `stepOn` (paso apagado y encendido) y `knob` (mandos circulares).
  > **Slots:** `background`, `bar` (top bar), `panel` (windows), `step` and `stepOn` (step off and on) and `knob` (round knobs).
- **Ajuste (`fit`):** `cover` llena el sitio, `tile` repite la imagen y `stretch` la estira.
  > **Fit:** `cover` fills the slot, `tile` repeats the image and `stretch` stretches it.

Un tema solo contiene datos: no puede ejecutar código ni conectarse a internet.
> A theme is only data: it can't run code or connect to the internet.
