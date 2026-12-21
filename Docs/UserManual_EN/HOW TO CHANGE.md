# How to change the manual

Everything is built from this folder. You need Windows, Node.js and Microsoft Edge (or Google Chrome).
The Russian manual is in `../UserManual_RU` and has the same chapters, pictures and anchors: change both together.

| What | Where |
|---|---|
| Text | `User Manual.md`: plain Markdown, opens in any editor |
| App version, date, edition | The first lines of the same file, between `---` |
| Original screenshots | `screens\` |
| Frames, numbers, cropping | `shots.json`, explained at the top of `annotate.ps1` |
| Finished pictures | `images\` (made from `screens\`, not edited by hand) |
| Look of the PDF | `style.css` |

## Build the PDF

1. If screenshots or frames have changed: `powershell -ExecutionPolicy Bypass -File annotate.ps1`
2. `node build.mjs`
3. Copy `User Manual.pdf` to `Win\docs\User Manual.pdf`: production builds take it from there.

The contents, page numbers and figure numbers are filled in automatically.
The builder warns you if a picture is missing or a link leads nowhere.

## Special marks in the text

- `**“Name”**`: a button or a field of the app (curly quotes).
- `(1)`: a red number, as in the picture.
- `![Caption](images/name.png){w=80}`: a picture 80 % of the page wide.
- `> [!NOTE]`, `[!TIP]`, `[!WARNING]`, `[!IMPORTANT]`: the colored boxes.
- `<!-- pagebreak -->`: start a new page.

## When a new build comes out

1. Correct `version` and `build` at the top of the text.
2. Go through "Quick start" and the changed chapters in the new build.
3. Replace the changed screenshots in `screens\` (1912x1002, without the window title) and build the PDF.
4. Cover the computer's number, the license owner's name and the activation QR code in the screenshots.
5. The app was renamed **ECG Master 12x** on 2026-12-21. Two pictures were taken before that and still show the old name
   "antiAI ECG Simulator": `setup.png` (the setup window: title, heading and folder) and `settings-bottom.png` (the name
   under "About"). Take them again from the first build that carries the new name, then delete this item.

## Teaching material in the pictures

The app supplies its course, questions, demo test and OSCE form only in Russian. The pictures show a small
English sample that was translated for this manual and is not part of the app. When the app gets
English material, take these pictures again and remove the chapter "What is in Russian in this version"
together with the notes that refer to it.
