/** Drawn once and stamped for every dot, so a graph of hundreds of notes costs no more than flat ones. */
function sprite(size: number, paint: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) paint(context);
  return canvas;
}

/** A chrome bead: sky, dark horizon and lit ground, as polished metal mirrors a room. */
function bead(dark: boolean) {
  return sprite(96, (context) => {
    context.arc(48, 48, 47, 0, Math.PI * 2);
    context.clip();
    const room = context.createLinearGradient(0, 0, 0, 96);
    for (const [at, color] of dark
      ? ([
          [0, "#ffffff"],
          [0.34, "#b9c4d4"],
          [0.52, "#2b323d"],
          [0.62, "#7f8b9b"],
          [1, "#eef3fa"],
        ] as const)
      : ([
          [0, "#8d97a5"],
          [0.36, "#4a5360"],
          [0.52, "#0e1218"],
          [0.64, "#3b434f"],
          [1, "#a9b3c0"],
        ] as const))
      room.addColorStop(at, color);
    context.fillStyle = room;
    context.fillRect(0, 0, 96, 96);
    const light = context.createRadialGradient(34, 26, 0, 34, 26, 26);
    light.addColorStop(0, "rgb(255 255 255 / 95%)");
    light.addColorStop(1, "rgb(255 255 255 / 0%)");
    context.fillStyle = light;
    context.fillRect(0, 0, 96, 96);
  });
}

/** The four-pointed star of the start page, small, for the notes everything hangs on. */
function glint(dark: boolean) {
  return sprite(160, (context) => {
    context.translate(80, 80);
    context.fillStyle = dark ? "#ffffff" : "#10141b";
    context.shadowColor = dark ? "#7f9bff" : "transparent";
    context.shadowBlur = 14;
    context.moveTo(0, -72);
    context.quadraticCurveTo(4, -4, 44, 0);
    context.quadraticCurveTo(4, 4, 0, 72);
    context.quadraticCurveTo(-4, 4, -44, 0);
    context.quadraticCurveTo(-4, -4, 0, -72);
    context.fill();
  });
}

export const createChromeBeads = (dark: boolean) => ({ bead: bead(dark), glint: glint(dark) });
