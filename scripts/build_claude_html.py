"""Genera claude.html (la versión que se publica como artifact en claude.ai) a partir de index.html.

Claude envuelve la página en su propio <html><head><body>, así que aquí se quitan esas
etiquetas y lo que solo sirve para la versión instalable (manifest, íconos, service worker).
Uso: python3 scripts/build_claude_html.py
"""
import pathlib
import re

root = pathlib.Path(__file__).resolve().parent.parent
src = (root / "index.html").read_text(encoding="utf-8")

drop = re.compile(
    r'^\s*(<!doctype html>|<html[^>]*>|</html>|<head>|</head>|<body>|</body>|'
    r'<meta charset[^>]*>|<meta name="viewport"[^>]*>|<meta name="(apple-mobile-web-app|mobile-web-app)[^>]*>|'
    r'<meta name="theme-color"[^>]*>|<link rel="(manifest|icon|apple-touch-icon)"[^>]*>)\s*$',
    re.IGNORECASE,
)
lines = [l for l in src.splitlines() if not drop.match(l)]
out = "\n".join(lines).strip() + "\n"
out = out.replace("<title>Rendiciones</title>",
                  '<title>Rendiciones</title>\n<meta name="claude:search" content="App para el teléfono que registra gastos con la foto de cada boleta y arma la rendición de gastos en PDF y CSV, con totales por categoría. Lee monto, fecha y categoría desde la foto. Cada persona del equipo entra con su cuenta y ve solo sus gastos. También: rendición de gastos, reembolsos, boletas.">\n<meta name="claude:viewport-fit-sides" content="cover">', 1)
header = "<!-- Generado por scripts/build_claude_html.py a partir de index.html. No editar a mano. -->\n"
(root / "claude.html").write_text(header + out, encoding="utf-8")
print("claude.html listo")
