# Part viewer

A local web app for looking at a 3D printed product before printing it: one colour per part, dimension lines, reference objects for scale, measuring, a section plane, and step-by-step playback of an assembly you declare.

![The sample model, exploded](docs/screenshot.png)

It reads FreeCAD (`.FCStd`) and STEP files through FreeCAD, and STL, OBJ and GLB files directly in the browser. It does not read 3MF. It never guesses how parts go together: assembly steps and exploded views come from an assembly file or from the editor in the app.

## Install

You need:

- [Node.js](https://nodejs.org) 24 or later
- [FreeCAD](https://www.freecad.org) 1.1, for `.FCStd` and STEP files only

Download or clone this repository, then in its folder:

```
npm install
npm run open -- examples/desk-vise/desk_vise.FCStd
```

The second command builds the app, starts the server in the background and opens the sample model in your browser (`http://127.0.0.1:5180`). `npm run stop` stops the server.

If FreeCAD is not installed at `C:/Program Files/FreeCAD 1.1`, set `freecadPython` in `part_viewer.config.json` to the Python interpreter that ships with FreeCAD. The app is developed and tested on Windows; macOS and Linux are untested.

## Use

- `npm run open -- path/to/model.FCStd` opens a CAD file, or a folder holding exactly one. The model is linked: it is exported again when the file changes.
- Or drop files on the page: one CAD file, or one or more mesh files. A dropped CAD file is exported once and the upload is deleted.
- "Open recent" lists opened models and removes them.

Exports and saved assemblies are kept under `data/` and `overrides/` in this folder. The server listens on `127.0.0.1` only.

## Assembly files

`<model name>.assembly.json` beside the CAD file is picked up when the model is opened by path; dropping one on an open model applies it too. "Edit assembly" in the app edits the same data and can download it as a file. `examples/` has two samples, each with the script that builds its CAD file: `lidded-box` is the shortest complete assembly file, `desk-vise` uses most of the format. They are made to show the viewer, not to be printed. See `schema/assembly.schema.json` for the format and section 8 of `docs/contracts.md` for its meaning.

## Share a model

`npm run bundle -- --models <id> --out <folder>` writes a read-only copy of the app with the chosen models, for any static file server. The server must be running; the id is the last part of the model's address.

## Develop

`npm run dev` runs the server and Vite together. `npm run verify` runs every check (type check, unit tests, exporter tests, browser tests in the installed Chrome). Tests build the CAD files they open, so the exporter and real-server tests need FreeCAD. `docs/contracts.md` is the reference for file formats, the server API and how features plug in.

## License

[MIT](LICENSE)
