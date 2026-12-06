"""The DJI Thermal SDK (TSDK), installed into the service's image by the Dockerfile (DJI_TSDK_DIR, with
DJI_TSDK_VERSION); locally without the image, point DJI_TSDK_DIR at an unpacked SDK's tsdk-core/lib/linux/release_x64."""
import os
import numpy as np

SDK_DIR = os.environ.get("DJI_TSDK_DIR", "/opt/dji-tsdk/lib")
SDK_VERSION = os.environ.get("DJI_TSDK_VERSION", "")
_thermal = {}


def dji_thermal(dtype=np.float32):
    """The DJI SDK wrapper (thermal.py), loaded once per dtype."""
    if dtype not in _thermal:
        from thermal import Thermal
        lib = lambda name: os.path.join(SDK_DIR, name)
        _thermal[dtype] = Thermal(dirp_filename=lib("libdirp.so"), dirp_sub_filename=lib("libv_dirp.so"),
                                  iirp_filename=lib("libv_iirp.so"), exif_filename=None, dtype=dtype)
    return _thermal[dtype]
