import { readFile, writeFile } from "node:fs/promises";
import { snapshot } from "@/headless/projects";
import { outlineText } from "@/headless/outline";

async function run() {
  const [project, viewId, output, ...files] = process.argv.slice(2);
  const json = JSON.parse(await readFile(project, "utf8"));
  const view = snapshot.parse(json.snapshot ?? json).views.find((v) => v.id === viewId);
  if (!view || !files.length || !output.endsWith(".svg"))
    throw Error("Projekt, Ansicht, Ausgabe.svg und Schriftdateien angeben.");
  const fonts = await Promise.all(files.map((path) => readFile(path)));
  const body = [];
  for (const layer of view.layers) {
    if (layer.kind !== "text") continue;
    let rendered;
    for (const font of fonts) {
      try {
        rendered = outlineText(layer, font);
        break;
      } catch {
        continue;
      }
    }
    if (!rendered) throw Error("Zeile oder Schrift prüfen · " + layer.id + " · " + layer.font + " " + layer.style);
    if (rendered.overflow) console.warn("Breite prüfen · " + layer.id);
    body.push('<g id="' + layer.id + '">' + rendered.paths + "</g>");
  }
  if (!body.length) throw Error("Keine Textebenen.");
  await writeFile(
    output,
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      view.width +
      '" height="' +
      view.height +
      '" viewBox="0 0 ' +
      view.width +
      " " +
      view.height +
      '">' +
      body.join("") +
      "</svg>",
    { flag: "wx" },
  );
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
