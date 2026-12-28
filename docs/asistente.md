# Usar mudio con un asistente de IA (MCP)
> Using mudio with an AI assistant (MCP)

[← mudio](../README.md)

mudio trae un servidor [MCP](https://modelcontextprotocol.io) para que un asistente de IA use el proyecto abierto en el navegador: ver qué hay, añadir canales y presets, escribir notas, crear patrones, ordenar el playlist, cambiar tempo, swing y volumen, tocar y parar, deshacer y exportar. Lo oyes al momento, y Ctrl+Z deshace cada cambio.
> mudio ships an [MCP](https://modelcontextprotocol.io) server so an AI assistant can work on the project open in your browser: inspect it, add channels and presets, write notes, create patterns, arrange the playlist, change tempo, swing and volume, play and stop, undo and export. You hear it right away, and Ctrl+Z undoes each change.

1. Añade el servidor a tu asistente. Hace falta Node.js 22.18 o posterior; la orden es `node mcp/server.ts`, desde la carpeta de mudio. En los asistentes que se configuran con JSON:
   > Add the server to your assistant. It needs Node.js 22.18 or later; the command is `node mcp/server.ts`, from the mudio folder. For assistants configured with JSON:

   ```json
   {
     "mcpServers": {
       "mudio": { "command": "node", "args": ["/ruta/a/mudio/mcp/server.ts"] }
     }
   }
   ```
2. En mudio, en **Configuración › Asistente**, marca «Conectar con el servidor MCP de mudio». Cuando ponga «Conectado», pídele cosas, como «haz un bajo acid de cuatro compases en la menor».
   > In mudio, under **Settings › Assistant**, tick "Connect to the mudio MCP server". Once it says "Connected", ask away, for example "make a four-bar acid bassline in A minor".

El servidor solo escucha en tu equipo (`127.0.0.1`, puerto 7377; otro con `--port`, y el mismo en Configuración) y solo acepta páginas de `localhost`. Si abres mudio desde otra dirección, añádela con `--origin` o en `MUDIO_ORIGINS`. Con la opción apagada, mudio no se conecta a nada.
> The server only listens on your machine (`127.0.0.1`, port 7377; change it with `--port` and set the same one in Settings) and only accepts `localhost` pages. If you open mudio from another address, add it with `--origin` or in `MUDIO_ORIGINS`. With the option off, mudio connects to nothing.
