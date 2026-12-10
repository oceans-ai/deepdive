---
id: upload-data
title: Uploading data
summary: Upload photos, thermal images, videos and X-ray images into data sets, what deepdive reads from drone files, and keeping data sets tidy.
area: review
industries: all
keywords: upload, data set, dataset, folder, photos, images, thermal, radiometric, video, X-ray, drone, DJI, EXIF, GPS, metadata, duplicates, dual camera, zoom, twin, drag and drop
order: 20
---
## Where to upload
In the inspection's **Review** tab:
- {needs: edit} **Upload** at the top left, then choose the files; or drop files onto the list on the left. They go into a new data set named "Upload" and the date and time.
- {needs: edit} **Into a data set you already have:** its menu (⋮) › **Add files**.

Photos and videos are accepted (JPEG, PNG, radiometric JPEG and TIFF, WebP, HEIC; MP4, MOV, WebM and the like); other files are left out. Pictures that could run as a page (SVG) are refused, for safety.

## Before the files are sent
- **Some of these files are here already:** when files are in this inspection already (or chosen twice), choose **Upload the n new**, or **Upload all anyway** to add copies. Files that are in another inspection of the {{asset}} are said, and uploaded here too.
- **Sorted by camera:** when a folder holds images from more than one camera (a dual thermal and visual drone camera), each camera's images go into a data set of their own, and each thermal image is paired with the visual image taken with it. Zoom images go with the visual ones and are shown from their capture's wide image.

## While it uploads
The upload runs in the background with its progress in the top bar: you can leave the page, but keep the browser tab open. One upload runs at a time for you; another waits its turn. Files that fail are listed under the list with **Retry**.

## What deepdive reads from the files
Each image is prepared once it is stored: a thumbnail and a medium copy for display (the original is kept and used for AI and measurements), and from its metadata:
- the time it was taken and the camera (make and model), shown under the item's name in Review;
- its GPS position, and from the drone's height, the camera and its heading, the ground the image's corners see (used to place images on a plant layout or a map);
- for thermal images, the temperatures of every pixel (DJI and FLIR radiometric images).

Items appear in the list as they are processed. A video gets a poster frame; **Capture this frame** under the player saves a frame as an image to mark findings on.

## Data sets
A data set is one upload, flight or batch of data of one kind. Its menu (⋮) has:
- {needs: edit} **Name, source, type and note:** rename it; say its **Source** (when your organisation has data sources); its **Type of data**: **RGB images**, **Thermal**, **Videos**, **X-ray**, **PAUT / UT scans** (C-scans, S-scans and corrosion maps exported as images) or **Other data**. The type decides which defect classes are offered on its images, and the method of the findings marked on them: change the type (say, photos that are really PAUT scans) and the findings already marked on its images take the new method. In an inspection that uses only UT, PAUT or PEC, uploaded images go into a **PAUT / UT scans** data set.
  - Thermal data sets also have **Capture conditions** (air temperature, irradiance, wind, humidity, emissivity, reflected temperature, distance): emissivity, reflected temperature, distance, humidity and air temperature are used when temperatures are read; those left empty are the camera's own.
  - Data sets that aren't thermal have **Close-ups of defects**, for pictures cut close around defects (from another inspector's report, say).
  - **Equipment used:** ticked by itself when the images name a camera in your equipment register; tick what else was used. A camera not in the register is marked "not in the register: add it".
- **Comments and history** of the data set.
- {needs: edit} **Add files**, **Select all**, **Find duplicates** (images uploaded more than once in this inspection) and **Delete data set**.
- **Place on the plant layout**, **Read temperatures again**, **Scan data set** and **Scan results** for thermal and solar data. See [Thermal findings](help:thermal-findings).
- **Build a 3D model** from its photos, when the {{asset}} uses 3D models (at least 5 photos).

Under each data set, a strip shows the weather it was captured in and checks it against your capture limits. See [Capture conditions](help:capture-conditions).

## Moving items between data sets
Select items (tick their boxes in the list; Shift+click ticks a run of them), then **Move to…** a data set or **A new data set**. **Put at tag…** (when the {{asset}} has tags) links them to a part of it; **Reviewed** marks them reviewed; **Delete** removes them.

## The first time
A new inspection's Review shows "No data yet. Upload images or videos, or drop them here." Start with **Upload**.

## Good to know
- If your organisation asks for it, uploading asks you to confirm that the photos show no one, or that you will mark those that do (Review › Details › **Shows people**).
- Only the inspection's Owners and Editors (not read only) can upload, move or delete data.
- Older inspections may show nested folders; they are listed like data sets.

## Related
- [Review](help:review)
- [Recording findings in Review](help:review-findings)
- [Capture conditions](help:capture-conditions)
