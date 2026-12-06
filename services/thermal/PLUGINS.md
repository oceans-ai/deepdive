# Thermal SDK binaries

The DJI Thermal SDK (`libdirp` and its `libv_*` libraries) is not stored in this repository. The Dockerfile
downloads it from DJI when the image is built (version, address and SHA-256 are build arguments there), keeps only
the Linux x64 libraries, DJI's reference tool `dji_irp` and the licence, and installs them at `/opt/dji-tsdk`
(`DJI_TSDK_DIR`, `DJI_TSDK_VERSION`). `utils/dji_sdk.py` loads it for every module. The licence: the SDK's main
parts are MIT; its `libv_*` libraries may only be used together with `libdirp` (as here); the rest is under DJI's
SDK EULA.

To update it, change the three build arguments in the Dockerfile (`sha256sum` of the new zip), rebuild, and run
`tests/verify_dji.py` in the image: it compares this service's temperatures with `dji_irp` on DJI's sample image
of every supported camera, with each camera's recorded parameters and with entered conditions.

Running the service outside the image: unpack the SDK and set `DJI_TSDK_DIR` to its
`tsdk-core/lib/linux/release_x64` (and `LD_LIBRARY_PATH` to the same). A `plugins/` folder from older setups is no
longer used (and is left out of the image). `exiftool` is installed from the OS package in the Dockerfile.
