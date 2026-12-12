// Run in the Figma plugin sandbox with a trusted prepare_handoff response.
// Never fetch a user-provided locator. Supply existing Figma image hashes or
// fill the returned node IDs with the corresponding raster assets afterwards.
async function placeProject(figma, project, hashes = {}) {
  if (project.schema !== "langvas.project/v1") throw Error("Unsupported project");
  const { views } = project.snapshot;
  if (!views.length) throw Error("No visual views");
  const paint = (hex) => [{ type: "SOLID", color: figma.util.rgb(hex) }];
  const font = (l) => ({ family: l.font, style: l.style });
  for (const view of views)
    for (const l of view.layers) {
      if (l.kind === "text") await figma.loadFontAsync(font(l));
    }
  const page = figma.createPage();
  page.name = project.project + " · " + project.brandId + " / draft";
  await figma.setCurrentPageAsync(page);
  const frames = [],
    images = [],
    overflow = [];
  let x = 0;
  for (const view of views) {
    const frame = figma.createFrame();
    frame.name = view.id + " · " + view.medium;
    frame.resize(view.width, view.height);
    frame.clipsContent = true;
    frame.x = x;
    frame.y = 0;
    x += view.width + 80;
    frames.push(frame.id);
    for (const l of view.layers) {
      const node = l.kind === "text" ? figma.createText() : figma.createRectangle();
      frame.appendChild(node);
      node.name = l.id;
      node.x = l.x;
      node.y = l.y;
      node.resize(l.width, l.height);
      if (l.rotation) node.rotation = l.rotation;
      if (l.kind === "image") {
        const hash = Object.prototype.hasOwnProperty.call(hashes, l.resource) ? hashes[l.resource] : null;
        const scaleMode = l.fit === "cover" ? "FILL" : "FIT";
        node.fills = hash ? [{ type: "IMAGE", imageHash: hash, scaleMode }] : [];
        node.setSharedPluginData("langvas", "resource", l.resource);
        images.push({ id: node.id, resource: l.resource, scaleMode });
      } else {
        node.fills = paint(l.color);
        if (l.kind === "text") {
          node.fontName = font(l);
          node.fontSize = l.size;
          node.letterSpacing = { unit: "PERCENT", value: l.tracking };
          node.textAlignHorizontal = l.align.toUpperCase();
          node.textAutoResize = "HEIGHT";
          node.characters = l.text;
          if (node.height > l.height + 1) overflow.push(node.id);
          if (l.outline) {
            node.strokes = paint(l.outline.color);
            node.strokeWeight = l.outline.width;
            node.strokeAlign = "OUTSIDE";
            node.strokeJoin = "ROUND";
            node.effects = [
              {
                type: "DROP_SHADOW",
                color: { ...figma.util.rgb(l.outline.color), a: 1 },
                offset: { x: 0, y: l.outline.offset },
                radius: 0,
                visible: true,
                blendMode: "NORMAL",
              },
            ];
          }
        }
      }
    }
  }
  return { page: page.id, frames, images, overflow };
}
