---
id: asset-models
title: Models & drawings
summary: An {{asset}}'s 2D drawings, plant layout and 3D models: upload them, build a model from photos, choose the primary reference, and see findings placed on a model.
area: assets
screens:
  - /dashboard/assets/:assetId/models
industries: all
keywords: models, drawings, 2D drawing, technical drawing, 3D model, mesh, glb, obj, 3d tiles, baseline, primary reference, upload model, camera file, Pix4D, Metashape, RealityCapture, findings on the model, plant layout, turbine model
order: 70
---
## What this screen is for
**Models & drawings** holds what the {{asset}} is drawn as: its 2D drawings, its plant layout (solar blocks) and its 3D models. Labels you place on a drawing or a model become the {{asset}}'s tags; a label with the same name on a drawing and a model is the same tag. Findings marked on photos can be placed on a 3D model.

## What you can do here
- **Switch between them:** **2D drawings** or **3D model** (when the {{asset}}'s kind has both).
- {needs: edit} **Choose the primary reference:** **2D drawing** or **3D model**. It opens first on the Overview and the Tags & data map, new tags are placed on it first, and comparisons and reports use it.

### 2D drawings
- {needs: edit} **Add a drawing:** **Add your technical drawing** (an image: a scanned or exported drawing, a plan, a P&ID). Up to 20; the strip at the side switches between them, and the bin deletes one.
- Tags are placed on a drawing in **Tags & data map** (**Place a tag**: **Point** or **Area**). See [Tags & data map](help:asset-tags).

### 3D models
- {needs: edit} **Upload a model:** **Add 3D model** › **Choose a file** (a .glb or .gltf; an .obj, zipped with its .mtl and textures to keep its materials; or an already tiled model, .3tz or a .zip with tileset.json) › a **Name** › **Not from an inspection (design, CAD)** or **From** one of its inspections (photogrammetry, a scan) › **Upload**. Large models are tiled, so they stream as you zoom; you can leave the page while that runs.
  - **Cameras (optional):** the camera file of a model built elsewhere (Pix4D: Export › Project as OPF, zipped; Metashape: Export Cameras as Agisoft XML; RealityCapture or RealityScan: Export Registration as COLMAP, zipped), **Built in** (or found from the file) and **Photos:** the data set they belong to. With it, findings marked on those photos can be placed on the model. A model already uploaded gets one with **Add its camera file**.
  - **Tiling:** **Automatic (by file)** unless you need another.
  - If it shows on its side, turn it with the viewer's **Up** control.
- {needs: edit} **Build a model from photos:** **Build from photos** › the inspection › the data set › **Continue**: the build form opens in Review. See [Building a 3D model from photos](help:photogrammetry).
- **Pick a model:** the tabs above the viewer (**Baseline** marks the main one; an inspection's name shows which inspection it came from). {needs: edit} **Make baseline**, **From …** (the inspection it was made from) and **Delete**.
- **See findings on it:** "N findings on the model" with **Show them** / **Hide them**: dots in severity colours, a click shows the finding with **Open in Review**. **Place again (N marked or changed since)** places newer ones. In Review, a placed finding says **On the 3D model: …** and opens it here.

## The first time
- **2D:** an empty page with **Add your technical drawing**.
- **3D:** **No 3D model yet**, with **Add 3D model** and, once the {{asset}} has an inspection with photos, **Build from photos**.
- If neither shows: "Drawings and 3D models are switched off for … in this organisation." An administrator switches them on per kind of {{asset}} in Admin › Industry packs.

## For your industry
:::industry solar
A block's main 2D reference is its **Plant layout** (a DXF, KMZ, KML or zipped shapefile, read into named modules); **Other drawings** holds image drawings. DXF and map files go under **Plant layout**, not as technical drawings. 3D models are off for blocks unless your administrator switches them on. See [Solar plant layouts](help:solar-plant-layout).
:::
:::industry wind
A turbine's 3D model is made from its type or sizes: give them under **Details › Turbine**. Its panel then shows the turbine with each inspection's pose (**Inspection**), the photos placed on it, **Change the pose**, **Place another inspection's photos**, **Turn the rotor round** and **Call the next blade A**. A photogrammetry model of the turbine can show the turbine model over it (**Fit the turbine model to this**, **Show / Hide the turbine model**). See [Wind turbine maps](help:wind-turbine-maps).
:::
:::industry offshore process generic
A 3D model is usually a design model (CAD, exported as glTF or OBJ) or a photogrammetry model from a drone survey. Give it **From** an inspection when it was made from that inspection's photos, so inspections' models can be compared.
:::

## Good to know
- Findings can be placed on a model only when it has cameras matched to the photos (built here, or a camera file added) and an OBJ mesh (built here, or uploaded as .obj or a zip with one). Findings can't be placed on an uploaded glTF or an already tiled model yet.
- Those who can see the {{asset}} see its drawings and models; its editors change them.

## Related
- [Building a 3D model from photos](help:photogrammetry)
- [Tags & data map](help:asset-tags)
- [Tags: an asset's parts](help:tags)
- [Solar plant layouts](help:solar-plant-layout)
- [Wind turbine maps](help:wind-turbine-maps)
- [Industry packs](help:admin-industry-packs)
