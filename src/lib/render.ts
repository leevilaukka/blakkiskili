// SVG → PNG for Telegram (which doesn't display SVG photos). resvg is a native renderer:
// no browser. It uses system fonts; the Docker image installs DejaVu Sans.
//
// Asynchronous: a chart takes tens of milliseconds to draw, and drawing it on the main thread
// would hold up every update, request and live stream meanwhile. renderAsync draws on a thread
// of its own and the event loop carries on.

import { renderAsync } from "@resvg/resvg-js";

export async function svgToPng(svg: string, scale = 2): Promise<Uint8Array> {
  const rendered = await renderAsync(svg, {
    fitTo: { mode: "zoom", value: scale },
    font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" },
  });
  return rendered.asPng();
}
