# Archivos y versiones
> Files and versions

[← mudio](../README.md)

Proyectos (`.mudio`), entornos (`.mdenv`), temas (`.mdtheme`), presets (`.mdpreset`), canales (`.mdchannel`) y pistas de mixer (`.mdmixer`) son ZIP que empiezan por `manifest.json`, sin comprimir. Los antiguos `.wstudio`, `.wsenv` y `.wstheme` se abren igual.
> Projects (`.mudio`), environments (`.mdenv`), themes (`.mdtheme`), presets (`.mdpreset`), channels (`.mdchannel`) and mixer tracks (`.mdmixer`) are ZIP files starting with an uncompressed `manifest.json`. Older `.wstudio`, `.wsenv` and `.wstheme` files still open.

| Dato | Qué dice |
|---|---|
| `format` | Qué es: un proyecto, un entorno, un tema, un preset, un canal o pistas de mixer |
| `version` | Versión del formato con que se guardó |
| `compatible` | Versión más antigua del formato que puede leerlo |
| `app` | Versión de mudio que lo guardó |
| `compression` | Compresión elegida al guardar (Deflate, Zstandard o ninguna); no depende de la versión |
| `agreement` | Cuándo y en qué idioma se aceptaron las condiciones de uso. Los temas no lo llevan |
| `info` | En un proyecto: título, autor y género, si los tiene. En un canal o un preset, qué instrumento es |

> | Field | Meaning |
> |---|---|
> | `format` | What it is: a project, an environment, a theme, a preset or mixer tracks |
> | `version` | Format version it was saved with |
> | `compatible` | Oldest format version that can read it |
> | `app` | mudio version that saved it |
> | `compression` | Compression chosen when saving (Deflate, Zstandard or none); independent of the version |
> | `agreement` | When and in which language the terms of use were accepted. Themes don't carry it |
> | `info` | In a project: title, artist and genre, if set. In a channel or a preset, which instrument it is |

- **Archivo antiguo:** se convierte al abrirlo, pasando por cada versión intermedia.
  > **Older file:** converted on open, step by step through every version in between.
- **Más nuevo, pero compatible:** se abre y avisa de que puede faltar algo.
  > **Newer but compatible:** opens, with a warning that something may be missing.
- **Más nuevo e incompatible:** no se abre, y pide actualizar mudio.
  > **Newer and incompatible:** doesn't open, and asks you to update mudio.

Cada pieza del ZIP lleva el identificador estándar de su compresión: se puede añadir otra sin cambiar la versión del formato.
> Each ZIP entry carries the standard id of its compression, so new ones can be added without changing the format version.
