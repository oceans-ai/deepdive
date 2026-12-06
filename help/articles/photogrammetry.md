---
id: photogrammetry
title: Building a 3D model from photos
summary: Turn an inspection's drone or hand-held photos into a 3D model (photogrammetry), check the photos first, follow the build, and put findings on the model.
area: assets
industries: all
keywords: photogrammetry, 3D model from photos, build a 3D model, reconstruction, OpenDroneMap, ODM, mesh, orthophoto, point cloud, ground control, GCP, gcp_list, quality report, mapping flight, orbit, structure, fast, standard, high detail
order: 75
---
## What this is for
deepdive can build a textured 3D model from an inspection's photos, on your own installation. Findings marked on those photos are then placed on the model, so you see where each one is on the structure.

## Before you start
- The {{asset}}'s kind must have 3D models switched on (Admin › Industry packs, per kind of {{asset}}).
- You need to be able to change the inspection the photos belong to.
- Upload the photos to an inspection first, as a data set: at least 5, up to 3,000 at a time (JPEG or TIFF).
- Photos for a model: take them from far enough back that each shows a good part of the structure and its edges, not a close-up of plain paint; overlap each with the one before by about 70–80 %; for a structure, circle it at two or three heights. Close-ups of defects can stay in the inspection; they just don't build a model on their own.

## How to build one
1. {needs: edit} **Open the build form:** in the inspection's Review, the data set's menu › **Build a 3D model**; or from the {{asset}}'s **Models & drawings** › **Build from photos** › the inspection › the data set › **Continue**.
2. **Which photos:** the data set, and, when the inspection has others of the same kind (one flight uploaded in parts), tick them too, or **All of them**. Visual and thermal photos don't mix in one model.
3. **The photo check:** a sample of the photos is looked at for detail and overlap. It says **The photos look suitable**, **The model may come out patchy**, or **A decent model is unlikely from these photos** with why and how to take better ones (the button then says **Build anyway**).
4. **Capture:** **A mapping flight looking down (an orthophoto too)** or **Around or along a structure**.
5. **Detail:** **Fast: a first look**, **Standard**, or **High detail (slow)**. Faster builds use smaller copies of the photos.
6. **Ground control** (optional): a file of points surveyed on the ground and marked on the photos (OpenDroneMap's gcp_list.txt, or a table with name, x, y, z, image, px, py; for a table, give its coordinate system's EPSG code). The model then sits where it really is. The file is checked before the build starts: at least 3 points, each marked on 2 photos or more.
7. **Build.** The form says roughly how long it will take on your installation.

The build runs in the background: follow it in the top bar, and leave the page if you like. The model appears in **Models & drawings** with its progress (finding the cameras, the dense point cloud, the mesh, texturing …).

## When it is ready
- **Its quality line:** how many photos were placed, matched points, the reprojection error, the ground sample distance (cm per pixel), the area, the ground control error, and the settings used.
- **Its files:** **Quality report (PDF)**, **Orthophoto (GeoTIFF)** (mapping flights), **Point cloud (LAZ)** and **Cameras (JSON)**.
- **Findings on the model:** the findings already marked on its photos are placed on it by themselves; findings marked later are placed with **Place again**. In Review, a placed finding links to its spot on the model.

If it failed, the model says why; build it again from the data set's menu in Review, with another setting or more photos.

## For your industry
:::industry wind
Blades are plain white and rarely build well from photos; a turbine's model is made from its sizes instead (Details › Turbine), and its photos are placed on it from the drone's records. A photogrammetry model still helps for photos without GPS: the turbine model can be fitted to it (**Fit the turbine model to this**), which places those photos. See [Wind turbine maps](help:wind-turbine-maps).
:::
:::industry solar
For a plant, a mapping flight looking down gives an orthophoto; findings are placed on the plant layout rather than on a model, so 3D models are off for blocks unless switched on.
:::

## Good to know
- One build runs at a time on an installation; others wait their turn. A graphics card (GPU) makes builds much faster.
- A build that runs out of memory tries again with less, and the model says so.
- Thermal photos carry little detail: a thermal model is placed from its visual twins, so upload both.
- Photos without GPS still build, but the model has no scale or north of its own.
- Cancelling the task in the top bar stops the build; the model then says **Cancelled**.

## Related
- [Models & drawings](help:asset-models)
- [Wind turbine maps](help:wind-turbine-maps)
