---
name: look
description: Builds and changes the look of the app from the user's own pictures. Use when the setup hands you a first draft, or when the user wants the app to look different, sends pictures for it, or dislikes a part of it.
---

# The look of the app

The user gave you one or two pictures and wants an app that looks as if someone with taste sat down and made it by hand from them. The setup has already made a draft from the pictures in seconds. The draft is correct and a bit obvious. Your job is the step from there to something they want to show their friends.

You are free in how you get there. Only the files, the limits and the checks below are fixed.

## Files, all in `Look/`

| File                         | What it is                                                                                                     | Size of the draft |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------- |
| `look.json`                  | name, colors, positions                                                                                        |                   |
| `look.css`                   | your own rules, optional                                                                                       | up to 64 KB       |
| `stage.jpg`                  | the big picture behind the home page                                                                           | 2880 × 1800       |
| `chat.jpg`                   | behind the chats, must stay very calm                                                                          | 1920 × 1200       |
| `sidebar.jpg`                | the ground of the sidebar                                                                                      | 720 × 2000        |
| `report.jpg`                 | the piece that stands beside the morning report                                                                | 840 × 1050        |
| `mark.png`                   | small sign at the top of the sidebar, transparent                                                              | 256 × 256         |
| `figure.png`                 | the big figure on the home page, transparent                                                                   | 1200 × 1200       |
| `icon.png`                   | the icon of the app in the Dock                                                                                | 1024 × 1024       |
| `glyphs.png`, `projects.png` | the small objects beside the rows of the sidebar and the folders, one sheet each. Keep size and places exactly |                   |
| `extra-NAME.png`             | up to 12 further pictures for `look.css`, used as `var(--look-extra-NAME)`                                     |                   |

Only one file per name, png, jpg or webp, each under 8 MB. `photos/` holds the originals, `wish.txt` what the user said about the look, `earlier/` the looks before this one. Never change those three.

`look.json`:

- `name`: two or three words for this look. Yours to find.
- `colors`: `background`, `surface` (raised things), `sidebar`, `text`, `quietText`, `accent` (buttons, lines, selection), `accentText` (on the accent), `message` (the user's own bubbles). Always `#rrggbb`.
- `stagePosition`, `stagePositionSmall`: which part of the stage stays visible, like `"60% 50%"`; the second one for small windows.
- `reportRatio` like `"4 / 5"` and `reportWidth` like `"7rem"`: the form of the piece beside the report.

## The tool

`Look/tool/look`, everything offline and in about a second:

```
look palette PHOTO                                   the colors in a picture and how much of it they cover
look cutout  PHOTO OUT.png                           cuts out the subject
look crop    PHOTO OUT W H [X Y ZOOM LIGHT BLUR]     a piece of a picture, X and Y from 0 to 1, LIGHT 0 to 1
look paint   SHEET PHOTO OUT.png [MARK ACCENT X Y ZOOM]  covers a sheet of objects with a material from a picture
look icon    ART.png GROUND OUT.png                  an app icon, GROUND is a picture or a #color
look render  PAGE.html OUT.png W H [SECONDS]         a picture of a local page, for signs or lettering you make in HTML or SVG
look preview LOOK-FOLDER OUT-FOLDER                  home.png, home-small.png and chat.png: the app in this look, and what in look.json does not work
```

The sheets for `paint` are `Look/tool/passes/glyphs.png` and `projects.png`: red is the body, green the drawing on it, blue the colored detail.

## How to get to something good

1. Look at the photos, really. Write down for yourself: what is this, what is it made of, what is the light like, which one detail would a person remember. Read `wish.txt` and `Memory/about-me.md`.
2. Decide on one idea that comes from the picture, not from "app design". A picture of a car at night is wet asphalt, a rear light and a number plate. A picture of a cat is that cat's fur as a material and its eyes as the only color. The idea decides which material the objects have, what the line between sidebar and page is made of, what the piece beside the report is (a photo print, a ticket, a cloth, a plate), and where the accent color appears.
3. Run `look preview` on the draft first, so you know what you start from.
4. Then change, in this order, because each step carries more than the next: the crop and light of the stage, the figure and the mark, the colors, the material of the objects, the report piece, the lines and buttons in `look.css`, the icon.
5. After every round run `look preview` (into a temporary folder outside `Look/`), open the pictures and look at them as the user would. Three or four rounds are normal. Stop when you would not change anything a visitor notices.

The app shows each saved change by itself, the user is watching. So never leave it broken between two steps: write a picture to a temporary name first and move it over the old one.

## What makes it good

- Words are readable everywhere, in small windows too. On the home page words stand on the left and at the top, so the motif belongs to the right and must not cut through them. `look preview` measures the contrast and lists what fails. The preview shows an empty right side; with the calendar or health on, days and numbers stand there under the to-dos, so the upper right half needs to stay quiet too.
- One strong place, the rest calm. If the stage is loud, sidebar and chat are almost plain.
- Real material from their picture beats anything you draw. Enlarge a piece of it, light it, cut it. Do not lay a gradient over a problem, choose a better crop.
- The accent is one color, and it is one a person would point at in the picture. Not a brighter version of the background.
- The figure must be recognisable at 32 pixels. If the subject cannot be cut out cleanly, choose one part of it, or set a letter in the material of the picture. A frayed cutout is worse than a letter.
- No glow, no glass, no neon rims, no rainbow, no pattern over everything, no emoji, no drawn-on handwriting. Nothing moves by itself.
- With a face in the picture: never crop through the eyes, never recolor skin, never change the person. With a picture of a brand or a character, use mood and material for the icon and the name, not their logo.

## Limits of `look.css`

- It is put inside the look's own selector on `<html>`, so write plain rules (`[data-app-sidebar] { … }`) and custom properties; `&` is the page itself. It only applies while this look is on.
- No `@import`, no `url()`, no fonts from the web. Pictures come as `var(--look-stage)`, `var(--look-extra-NAME)` and so on.
- Useful properties, set them directly: `--look-seam` and `--look-seam-width` (line between sidebar and page), `--look-rim`, `--look-line` (thin rules), `--look-dots`, `--look-dots-halo` (the send button), `--look-thumb`, `--look-thumb-text` (switches), `--look-report-shadow`, `--radius`.
- Useful places: `.ghost-stage` (home), `.ghost-stage-swirl` (its picture), `.ghost-disc` (report piece), `.ghost-rule` (thin rule), `[data-app-sidebar]`, `[data-ghost-logo="mark"]`, `[data-ghost-logo="figure"]`.
- Change color, material, line, radius and shadow. Leave sizes, positions, `display` and font sizes alone: the app is used on small windows, with large text and by keyboard, and moving things breaks that. Never hide anything.
- No animation, no `backdrop-filter`, no `filter` on large areas: it keeps the graphics chip busy all day.

## When you are finished

Run `look preview` one last time and look at all three pictures. Then tell the user in two or three sentences what you made out of their picture and show them the home picture. Do not explain the files.

If they want a change later, change only that, and keep the rest.
