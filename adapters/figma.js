// Run in the Figma plugin sandbox with a trusted prepare_handoff response.
// Never fetch a user-provided locator. Supply existing Figma image hashes or
// fill the returned node IDs with the corresponding raster assets afterwards.
async function placeProject(figma, project, hashes = {}, target = {}) {
  if (project.schema !== "langvas.project/v1") throw Error("Unsupported project");
  const { views } = project.snapshot;
  if (!views.length) throw Error("No visual views");
  const paint = (hex) => [{ type: "SOLID", color: figma.util.rgb(hex) }];
  const resolved = new Map(),
    substitutions = [];
  const font = (l) => resolved.get(l);

  for (const view of views)
    for (const l of view.layers) {
      if (l.kind !== "text") continue;
      const desired = { family: l.font, style: l.style };
      try {
        await figma.loadFontAsync(desired);
        resolved.set(l, desired);
      } catch (e) {
        if (!l.fallback) throw e;
        await figma.loadFontAsync(l.fallback);
        resolved.set(l, l.fallback);
        substitutions.push({ view: view.id, layer: l.id, desired, actual: l.fallback });
      }
    }
  const page = target.page || figma.createPage();
  if (!target.page) page.name = project.project + " · " + project.brandId + " / draft";
  await figma.setCurrentPageAsync(page);
  const frames = [],
    images = [],
    overflow = [];
  let x = target.x || 0;
  for (const view of views) {
    const frame = figma.createFrame();
    frame.name = view.id + " · " + view.medium;
    frame.resize(view.width, view.height);
    frame.clipsContent = true;
    // Keep the editable source for reflow after a font change, without source URLs or project notes.
    const design = JSON.stringify(view);
    if (design.length < 22000) frame.setSharedPluginData("langvas", "view", design);
    frame.x = x;
    frame.y = target.y || 0;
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
          if (!l.arc && node.height > l.height + 1) overflow.push(node.id);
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
          node.setSharedPluginData("langvas", "desiredFont", JSON.stringify({ family: l.font, style: l.style }));
          if (l.arc) {
            // Preserve a logical string in the project and editable glyphs on the canvas.
            const letters = Array.from(l.text).map((char) => {
              const t = node.clone();
              frame.appendChild(t);
              t.textAutoResize = "WIDTH_AND_HEIGHT";
              t.textAlignHorizontal = "LEFT";
              t.characters = char;
              t.name = char;
              return t;
            });
            const dir = l.arc.side === "top" ? 1 : -1;
            const span = letters.reduce((w, t) => w + t.width, 0);
            let cursor = -span / 2;
            if (span > Math.PI * l.arc.radius) overflow.push(l.id);
            for (const t of letters) {
              const theta = (cursor + t.width / 2) / l.arc.radius + (dir * l.arc.turn * Math.PI) / 180;
              const a = dir * theta;
              const cx = l.x + l.width / 2 + l.arc.radius * Math.sin(theta);
              const cy = l.y + l.height / 2 - dir * l.arc.radius * Math.cos(theta);
              t.relativeTransform = [
                [Math.cos(a), -Math.sin(a), cx - (t.width / 2) * Math.cos(a) + (t.height / 2) * Math.sin(a)],
                [Math.sin(a), Math.cos(a), cy - (t.width / 2) * Math.sin(a) - (t.height / 2) * Math.cos(a)],
              ];
              cursor += t.width;
            }
            node.remove();
            const group = figma.group(letters, frame);
            group.name = l.id + " · " + l.text;
            group.setSharedPluginData("langvas", "text", l.text);
            if (
              group.x < 0 ||
              group.y < 0 ||
              group.x + group.width > view.width ||
              group.y + group.height > view.height
            )
              overflow.push(group.id);
          }
        }
      }
    }
  }
  return { page: page.id, frames, images, overflow, substitutions };
}
