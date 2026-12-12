import { create } from "fontkit";
import { readFace, styleWeight } from "./fonts";
import { DirectionError } from "./memory";
import type { snapshot } from "./projects";
import type { z } from "zod";

type Text = Extract<z.infer<typeof snapshot>["views"][number]["layers"][number], { kind: "text" }>;

// Offline proof for licensed fonts unavailable in a design tool. Input is a
// validated project layer. No source font or SVG markup from the caller is embedded.
export function outlineText(layer: Text, bytes: Buffer) {
  const meta = readFace(bytes, layer.text);
  const weight = styleWeight(layer.style);
  if (
    !weight ||
    meta.family !== layer.font ||
    meta.missingGlyphs.length ||
    meta.italic !== /italic|oblique/i.test(layer.style) ||
    (meta.range ? weight < meta.range.min || weight > meta.range.max : weight !== meta.weight)
  )
    throw new DirectionError("Exakte Schrift, Schnitt oder Zeichen fehlen.");
  const source = create(bytes);
  if ("fonts" in source || /[\n\r]/.test(layer.text))
    throw new DirectionError("Nur einzelne Textzeilen werden unterstützt.");
  const font = meta.range ? source.getVariation({ wght: weight }) : source;
  const run = font.layout(layer.text);
  const scale = layer.size / font.unitsPerEm;
  const tracking = (layer.tracking * layer.size) / 100;
  const width = run.advanceWidth * scale + Math.max(0, run.glyphs.length - 1) * tracking;
  const arc = layer.arc;
  let cursor = arc
    ? -width / 2
    : layer.align === "center"
      ? (layer.width - width) / 2
      : layer.align === "right"
        ? layer.width - width
        : 0;
  const baseline = ((font.ascent + font.descent) * scale) / 2;
  const paths = run.glyphs
    .map((glyph, i) => {
      const pos = run.positions[i];
      const advance = pos.xAdvance * scale;
      let transform = "";
      if (arc) {
        const dir = arc.side === "top" ? 1 : -1;
        const theta = (cursor + advance / 2) / arc.radius + (dir * arc.turn * Math.PI) / 180;
        transform =
          "translate(" +
          (layer.x + layer.width / 2 + arc.radius * Math.sin(theta)) +
          " " +
          (layer.y + layer.height / 2 - dir * arc.radius * Math.cos(theta)) +
          ") rotate(" +
          (dir * theta * 180) / Math.PI +
          ") translate(" +
          -advance / 2 +
          " " +
          baseline +
          ")";
      } else {
        transform =
          "translate(" +
          layer.x +
          " " +
          layer.y +
          ") rotate(" +
          -(layer.rotation ?? 0) +
          ") translate(" +
          cursor +
          " " +
          font.ascent * scale +
          ")";
      }
      cursor += advance + tracking;
      return (
        '<path transform="' +
        transform +
        " scale(" +
        scale +
        " " +
        -scale +
        ") translate(" +
        pos.xOffset +
        " " +
        pos.yOffset +
        ')" d="' +
        glyph.path.toSVG() +
        '"/>'
      );
    })
    .join("");
  const outline = layer.outline;
  const shape = '<g fill="' + layer.color + '">' + paths + "</g>";
  // Stroke in frame coordinates, including when glyphs are scaled from font units.
  const border = outline
    ? '<g fill="' +
      outline.color +
      '" stroke="' +
      outline.color +
      '" stroke-width="' +
      (2 * outline.width) / scale +
      '" stroke-linejoin="round">' +
      paths +
      "</g>"
    : "";
  return {
    width,
    overflow: width > (arc ? Math.PI * arc.radius : layer.width),
    paths:
      (outline?.offset ? '<g transform="translate(0 ' + outline.offset + ')">' + border + "</g>" : "") + border + shape,
  };
}
