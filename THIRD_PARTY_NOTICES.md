# Third-party notices

deepdive includes and uses the third-party software, data and AI models below, each under its own licence. The full licence and notice texts are in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt). Generated 2026-12-06 by `dev/licences/notices.py`; regenerate before each release.

Where a component is offered under a choice of licences (for example `MIT OR GPL-3.0`), deepdive uses it under the permissive one.

## Images, programs, AI models and other components

| Component | Version | Licence | Used for | Source |
|---|---|---|---|---|
| PostgreSQL | 16 | PostgreSQL License | database | https://www.postgresql.org/about/licence/ |
| Keycloak | 26.8.2 | Apache-2.0 | sign-in | https://github.com/keycloak/keycloak |
| SeaweedFS | 3.80 | Apache-2.0 | file storage | https://github.com/seaweedfs/seaweedfs |
| Node.js | 22 | MIT | web app, API, jobs runtime | https://github.com/nodejs/node |
| Python | 3.8–3.12 | PSF-2.0 | service runtime | https://docs.python.org/3/license.html |
| OpenDroneMap (ODM) | 3.6.2 | AGPL-3.0 | photogrammetry (separate program; its source is offered with the installation) | https://github.com/OpenDroneMap/ODM |
| Obj2Tiles | 1.8.0 | AGPL-3.0 | 3D model tiling (separate program) | https://github.com/OpenDroneMap/Obj2Tiles |
| mago 3D tiler | 1.16.4 | MPL-2.0 | 3D model tiling (separate program) | https://github.com/Gaia3D/mago-3d-tiler |
| gltfpack (meshoptimizer) | 0.22 | MIT | 3D model compression (separate program) | https://github.com/zeux/meshoptimizer |
| Tesseract OCR with its English, German, French and Dutch data | 5 (Debian 12) | Apache-2.0 | reading scanned documents (separate program) | https://github.com/tesseract-ocr/tesseract |
| LibreOffice Writer, without its desktop parts | 26.8 (Debian 13) | MPL-2.0 | turning Word reports into pages for report import (separate program) | https://www.libreoffice.org |
| Liberation fonts | 2.1 (Debian 13) | OFL-1.1 | fonts for Word reports turned into pages | https://github.com/liberationfonts/liberation-fonts |
| DejaVu fonts | 2.37 (Debian 13) | Bitstream-Vera | fonts for Word reports turned into pages | https://dejavu-fonts.github.io |
| LibreOffice | Ubuntu 20.04 | MPL-2.0 | report document conversion (separate program) | https://www.libreoffice.org/about-us/licenses/ |
| ExifTool | 10.53 / 12.x | Artistic-1.0-Perl OR GPL-1.0-or-later | image metadata (separate program) | https://exiftool.org/#license |
| vLLM | 0.33.0 | Apache-2.0 | language model server (optional) | https://github.com/vllm-project/vllm |
| PyTorch (base image pytorch/pytorch:2.14.1-cuda12.6-cudnn9-runtime) | 2.14.1 | BSD-3-Clause | AI detector and trainer | https://github.com/pytorch/pytorch |
| NVIDIA CUDA and cuDNN runtime libraries (in the GPU images) | 12.6 / 9 | NVIDIA proprietary, redistributable (CUDA EULA, cuDNN SLA) | GPU acceleration (optional GPU images) | https://docs.nvidia.com/cuda/eula/ |
| OWLv2 base patch16 ensemble (weights) | google/owlv2-base-patch16-ensemble | Apache-2.0 | AI first look: defects named in words | https://huggingface.co/google/owlv2-base-patch16-ensemble |
| Segment Anything ViT-base (weights) | facebook/sam-vit-base | Apache-2.0 | AI first look: each defect's outline | https://huggingface.co/facebook/sam-vit-base |
| RF-DETR medium (weights) | Roboflow/rf-detr-medium | Apache-2.0 | starting point of trained models | https://huggingface.co/Roboflow/rf-detr-medium |
| DINOv2 small (weights) | facebook/dinov2-small | Apache-2.0 | the checker's image features | https://huggingface.co/facebook/dinov2-small |
| Apertus language models (weights; downloaded on the operator's choice, not shipped) | swiss-ai/Apertus-* | Apache-2.0 | self-hosted language model (optional; the default) | https://huggingface.co/swiss-ai |
| Ministral 3 and Mistral Small language models (weights; downloaded on the operator's choice, not shipped) | mistralai/Ministral-3-*, Mistral-Small-3.2, Mistral-Small-4 | Apache-2.0 | self-hosted language model (optional) | https://huggingface.co/mistralai |
| Swiss AI's vLLM build for Apertus 1.5 (image, optional) | ghcr.io/swiss-ai/vllm_apertus_1.5_release | Apache-2.0 (vLLM) | language model server for Apertus 1.5 (optional) | https://huggingface.co/swiss-ai/Apertus-v1.5-8B |
| Draco decoder (vendored) |  | Apache-2.0 | 3D viewer mesh decoding | https://github.com/google/draco |
| Basis Universal transcoder (vendored) |  | Apache-2.0 | 3D viewer texture decoding | https://github.com/BinomialLLC/basis_universal |
| DJI R-JPEG reader by SanNianYiSi (vendored, adapted: services/thermal/thermal.py) |  | MIT | reading DJI thermal images through the DJI Thermal SDK | https://github.com/SanNianYiSi/thermal_parser |
| leaflet-kmz (vendored, frontend/src/assets/script) |  | GPL-3.0 | KMZ files on the map (source: link) | https://github.com/Raruto/leaflet-kmz |
| Barlow, Barlow Semi Condensed, JetBrains Mono (fonts, via @fontsource) |  | OFL-1.1 | app typefaces | https://github.com/fontsource/font-files |
| Open-Meteo weather, air quality and marine data (fetched by the installation, not shipped) |  | CC-BY-4.0 data (Open-Meteo; ECMWF ERA5/IFS, Copernicus CAMS, DWD, NOAA); free API non-commercial only | environmental data | https://open-meteo.com/en/licence |
| GDACS disaster alerts (fetched by the installation, not shipped) |  | free use with credit (European Commission JRC and the United Nations); automatic alerts, not confirmed | disasters reported near assets | https://www.gdacs.org/About/termsofuse.aspx |
| OpenStreetMap map tiles and Nominatim search (default, replaceable) |  | ODbL-1.0 data; OSMF tile and Nominatim usage policies | every map (location picker, drawing maps, older 3D viewer's globe) | https://www.openstreetmap.org/copyright |

### Not included (supplied by each installation)

| Component | Terms | Note |
|---|---|---|
| DJI Thermal SDK | proprietary (DJI) | not shipped: each installation downloads it from DJI and supplies it (services/thermal/PLUGINS.md) |

## JavaScript packages (423)

By licence: MIT 330, Apache-2.0 36, ISC 24, BSD-3-Clause 7, BSD-2-Clause 6, OFL-1.1 3, 0BSD 3, Artistic-2.0 3, (MIT OR GPL-3.0-or-later) 2, CC-BY-4.0 1, (MPL-2.0 OR Apache-2.0) 1, (MIT OR WTFPL) 1, (MIT AND Zlib) 1, (BSD-2-Clause OR MIT OR Apache-2.0) 1, CC0-1.0 1, Unlicense 1, MIT-0 1, (MIT OR CC0-1.0) 1.

| Package | Version | Licence | Used in | Source |
|---|---|---|---|---|
| 3d-tiles-renderer | 0.5.3 | Apache-2.0 | viewer3d | https://github.com/NASA-AMMOS/3DTilesRendererJS |
| @ali-hm/angular-tree-component | 22.0.7 | MIT | frontend | https://github.com/ali-hm/angular-tree-component |
| @angular/animations | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/cdk | 22.2.6 | MIT | frontend | https://github.com/angular/components |
| @angular/common | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/compiler-cli | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/compiler | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/core | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/forms | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/localize | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/material | 22.2.6 | MIT | frontend | https://github.com/angular/components |
| @angular/platform-browser-dynamic | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/platform-browser | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @angular/router | 22.2.5 | MIT | frontend | https://github.com/angular/angular |
| @aws-sdk/checksums | 3.1002.7 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/client-s3 | 3.1182.0 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/core | 3.981.2 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-env | 3.972.86 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-http | 3.972.89 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-ini | 3.973.33 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-login | 3.972.94 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-node | 3.972.100 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-process | 3.972.86 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-sso | 3.973.30 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/credential-provider-web-identity | 3.972.92 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/middleware-sdk-s3 | 3.972.92 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/nested-clients | 3.998.5 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/s3-request-presigner | 3.1182.0 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/signature-v4-multi-region | 3.996.52 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/token-providers | 3.1177.0 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/types | 3.975.1 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws-sdk/xml-builder | 3.972.43 | Apache-2.0 | functions | https://github.com/aws/aws-sdk-js-v3 |
| @aws/lambda-invoke-store | 0.3.0 | Apache-2.0 | functions | https://github.com/awslabs/aws-lambda-invoke-store |
| @babel/code-frame | 8.0.6 | MIT | frontend | https://github.com/babel/babel |
| @babel/compat-data | 8.0.5 | MIT | frontend | https://github.com/babel/babel |
| @babel/core | 8.0.1 | MIT | frontend | https://github.com/babel/babel |
| @babel/generator | 8.1.0 | MIT | frontend | https://github.com/babel/babel |
| @babel/helper-compilation-targets | 8.0.7 | MIT | frontend | https://github.com/babel/babel |
| @babel/helper-globals | 8.0.6 | MIT | frontend | https://github.com/babel/babel |
| @babel/helper-string-parser | 8.0.8 | MIT | frontend | https://github.com/babel/babel |
| @babel/helper-validator-identifier | 8.0.6 | MIT | frontend | https://github.com/babel/babel |
| @babel/helper-validator-option | 8.0.0 | MIT | frontend | https://github.com/babel/babel |
| @babel/helpers | 8.1.0 | MIT | frontend | https://github.com/babel/babel |
| @babel/parser | 8.1.0 | MIT | frontend | https://github.com/babel/babel |
| @babel/runtime | 7.29.16 | MIT | functions | https://github.com/babel/babel |
| @babel/template | 8.0.0 | MIT | frontend | https://github.com/babel/babel |
| @babel/traverse | 8.1.0 | MIT | frontend | https://github.com/babel/babel |
| @babel/types | 8.1.0 | MIT | frontend | https://github.com/babel/babel |
| @fontsource/barlow-semi-condensed | 5.3.0 | OFL-1.1 | frontend | https://github.com/fontsource/font-files |
| @fontsource/barlow | 5.3.0 | OFL-1.1 | frontend | https://github.com/fontsource/font-files |
| @fontsource/jetbrains-mono | 5.3.0 | OFL-1.1 | frontend | https://github.com/fontsource/font-files |
| @jridgewell/gen-mapping | 0.4.0-beta.0 | MIT | frontend | https://github.com/jridgewell/sourcemaps |
| @jridgewell/resolve-uri | 3.1.0 | MIT | frontend | https://github.com/jridgewell/resolve-uri |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT | frontend | https://github.com/jridgewell/sourcemaps |
| @jridgewell/trace-mapping | 0.3.31 | MIT | frontend | https://github.com/jridgewell/sourcemaps |
| @mapbox/point-geometry | 1.1.0 | ISC | viewer3d | https://github.com/mapbox/point-geometry |
| @mapbox/vector-tile | 2.0.5 | BSD-3-Clause | viewer3d | https://github.com/mapbox/vector-tile-js |
| @ng-bootstrap/ng-bootstrap | 21.0.0 | MIT | frontend | https://github.com/ng-bootstrap/ng-bootstrap |
| @peculiar/asn1-cms | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-csr | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-ecc | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-pfx | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-pkcs8 | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-pkcs9 | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-rsa | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-schema | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-x509-attr | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/asn1-x509 | 2.11.1 | MIT | functions | https://github.com/PeculiarVentures/asn1-schema |
| @peculiar/utils | 2.0.3 | MIT | functions | https://github.com/PeculiarVentures/pvtsutils |
| @peculiar/x509 | 1.14.3 | MIT | functions | https://github.com/PeculiarVentures/x509 |
| @photostructure/tz-lookup | 11.8.0 | CC0-1.0 | functions | https://github.com/photostructure/tz-lookup |
| @popperjs/core | 2.11.8 | MIT | frontend | https://github.com/popperjs/popper-core |
| @smithy/core | 3.41.1 | Apache-2.0 | functions | https://github.com/smithy-lang/smithy-typescript |
| @smithy/credential-provider-imds | 4.5.2 | Apache-2.0 | functions | https://github.com/smithy-lang/smithy-typescript |
| @smithy/fetch-http-handler | 5.8.1 | Apache-2.0 | functions | https://github.com/smithy-lang/smithy-typescript |
| @smithy/node-http-handler | 4.14.2 | Apache-2.0 | functions | https://github.com/smithy-lang/smithy-typescript |
| @smithy/signature-v4 | 5.7.5 | Apache-2.0 | functions | https://github.com/smithy-lang/smithy-typescript |
| @smithy/types | 4.20.0 | Apache-2.0 | functions | https://github.com/smithy-lang/smithy-typescript |
| @standard-schema/spec | 1.1.0 | MIT | frontend | https://github.com/standard-schema/standard-schema |
| @tweenjs/tween.js | 23.1.2 | MIT | frontend | https://github.com/tweenjs/tween.js |
| @types/dragula | 3.7.5 | MIT | frontend | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/dxf | 4.6.5 | MIT | frontend | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/file-saver | 2.0.2 | MIT | frontend | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/gensync | 1.0.5 | MIT | frontend | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/geojson | 7946.0.16 | MIT | viewer3d | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/jsesc | 2.5.1 | MIT | frontend | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/node | 20.12.7 | MIT | functions | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/readable-stream | 4.0.25 | MIT | functions | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/trusted-types | 2.0.7 | MIT | frontend | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @types/ws | 8.18.2 | MIT | functions | https://github.com/DefinitelyTyped/DefinitelyTyped |
| abort-controller | 3.0.0 | MIT | functions | https://github.com/mysticatea/abort-controller |
| accepts | 1.3.8 | MIT | functions | https://github.com/jshttp/accepts |
| agent-base | 6.0.2 | MIT | functions | https://github.com/TooTallNate/node-agent-base |
| aggregate-error | 3.1.0 | MIT | functions | https://github.com/sindresorhus/aggregate-error |
| ansi-regex | 5.0.1 | MIT | functions | https://github.com/chalk/ansi-regex |
| ansi-regex | 6.6.0 | MIT | frontend | https://github.com/chalk/ansi-regex |
| ansi-styles | 4.3.0 | MIT | functions | https://github.com/chalk/ansi-styles |
| ansi-styles | 6.2.3 | MIT | frontend | https://github.com/chalk/ansi-styles |
| array-flatten | 1.1.1 | MIT | functions | https://github.com/blakeembrey/array-flatten |
| asn1js | 3.1.0 | BSD-3-Clause | functions | https://github.com/PeculiarVentures/ASN1.js |
| asynckit | 0.4.0 | MIT | functions | https://github.com/alexindigo/asynckit |
| atoa | 1.0.0 | MIT | frontend | https://github.com/bevacqua/atoa |
| axios | 1.21.1 | MIT | functions | https://github.com/axios/axios |
| base64-js | 1.3.1 | MIT | functions | https://github.com/beatgammit/base64-js |
| base64-js | 1.5.1 | MIT | frontend | https://github.com/beatgammit/base64-js |
| baseline-browser-mapping | 2.11.35 | Apache-2.0 | frontend | https://github.com/web-platform-dx/baseline-browser-mapping |
| bl | 4.1.0 | MIT | frontend | https://github.com/rvagg/bl |
| bl | 6.1.6 | MIT | functions | https://github.com/rvagg/bl |
| body-parser | 1.20.9 | MIT | functions | https://github.com/expressjs/body-parser |
| bootstrap | 4.6.0 | MIT | frontend | https://github.com/twbs/bootstrap |
| bowser | 2.15.1 | MIT | functions | https://github.com/bowser-js/bowser |
| broker-factory | 3.1.16 | MIT | functions | https://github.com/chrisguttandin/broker-factory |
| browserslist | 4.29.5 | MIT | frontend | https://github.com/browserslist/browserslist |
| buffer-from | 1.1.2 | MIT | functions | https://github.com/LinusU/buffer-from |
| buffer-writer | 2.0.0 | MIT | functions | https://github.com/brianc/node-buffer-writer |
| buffer | 5.7.1 | MIT | frontend | https://github.com/feross/buffer |
| buffer | 6.0.3 | MIT | functions | https://github.com/feross/buffer |
| bytes | 3.1.2 | MIT | functions | https://github.com/visionmedia/bytes.js |
| call-bind-apply-helpers | 1.0.2 | MIT | functions | https://github.com/ljharb/call-bind-apply-helpers |
| call-bound | 1.0.4 | MIT | functions | https://github.com/ljharb/call-bound |
| camelcase | 5.3.1 | MIT | functions | https://github.com/sindresorhus/camelcase |
| caniuse-lite | 1.0.30001823 | CC-BY-4.0 | frontend | https://github.com/browserslist/caniuse-lite |
| canvas | 3.2.3 | MIT | frontend | https://github.com/Automattic/node-canvas |
| chokidar | 5.0.0 | MIT | frontend | https://github.com/paulmillr/chokidar |
| chownr | 1.1.4 | ISC | frontend | https://github.com/isaacs/chownr |
| clean-stack | 2.2.0 | MIT | functions | https://github.com/sindresorhus/clean-stack |
| cliui | 6.0.0 | ISC | functions | https://github.com/yargs/cliui |
| cliui | 9.0.1 | ISC | frontend | https://github.com/yargs/cliui |
| color-convert | 2.0.1 | MIT | functions | https://github.com/Qix-/color-convert |
| color-name | 1.1.4 | MIT | functions | https://github.com/colorjs/color-name |
| combined-stream | 1.0.8 | MIT | functions | https://github.com/felixge/node-combined-stream |
| commander | 2.20.3 | MIT | frontend | https://github.com/tj/commander.js |
| commist | 3.2.0 | MIT | functions | https://github.com/mcollina/commist |
| concat-stream | 2.0.0 | MIT | functions | https://github.com/maxogden/concat-stream |
| content-disposition | 0.5.4 | MIT | functions | https://github.com/jshttp/content-disposition |
| content-type | 1.0.5 | MIT | functions | https://github.com/jshttp/content-type |
| contra | 1.9.4 | MIT | frontend | https://github.com/bevacqua/contra |
| convert-source-map | 1.9.0 | MIT | frontend | https://github.com/thlorenz/convert-source-map |
| convert-source-map | 2.0.0 | MIT | frontend | https://github.com/thlorenz/convert-source-map |
| cookie-signature | 1.0.6 | MIT | functions | https://github.com/visionmedia/node-cookie-signature |
| cookie | 0.7.2 | MIT | functions | https://github.com/jshttp/cookie |
| core-util-is | 1.0.2 | MIT | frontend, functions | https://github.com/isaacs/core-util-is |
| cors | 2.8.5 | MIT | functions | https://github.com/expressjs/cors |
| cron-parser | 4.9.0 | MIT | functions | https://github.com/harrisiirak/cron-parser |
| crossvent | 1.5.5 | MIT | frontend | https://github.com/bevacqua/crossvent |
| custom-event | 1.0.1 | MIT | frontend | https://github.com/webmodules/custom-event |
| dat.gui | 0.7.9 | Apache-2.0 | frontend | https://github.com/dataarts/dat.gui |
| dayjs | 1.11.23 | MIT | functions | https://github.com/iamkun/dayjs |
| debug | 2.6.9 | MIT | functions | https://github.com/visionmedia/debug |
| debug | 3.2.7 | MIT | functions | https://github.com/visionmedia/debug |
| debug | 4.4.3 | MIT | functions | https://github.com/debug-js/debug |
| decamelize | 1.2.0 | MIT | functions | https://github.com/sindresorhus/decamelize |
| decompress-response | 6.0.0 | MIT | frontend | https://github.com/sindresorhus/decompress-response |
| deep-extend | 0.6.0 | MIT | frontend | https://github.com/unclechu/node-deep-extend |
| delay | 5.0.0 | MIT | functions | https://github.com/sindresorhus/delay |
| delayed-stream | 1.0.0 | MIT | functions | https://github.com/felixge/node-delayed-stream |
| depd | 2.0.0 | MIT | functions | https://github.com/dougwilson/nodejs-depd |
| destroy | 1.2.0 | MIT | functions | https://github.com/stream-utils/destroy |
| detect-libc | 2.1.2 | Apache-2.0 | frontend | https://github.com/lovell/detect-libc |
| dijkstrajs | 1.0.3 | MIT | functions | https://github.com/tcort/dijkstrajs |
| dist-exiftool | 10.53.0 | Artistic-2.0 | functions | https://github.com/Sobesednik/dist-exiftool |
| dms-conversion | 3.1.3 | Unlicense | functions | https://github.com/WSDOT-GIS/dms-js |
| dom-serializer | 3.2.0 | MIT | functions | https://github.com/cheeriojs/dom-serializer |
| domelementtype | 3.0.0 | BSD-2-Clause | functions | https://github.com/fb55/domelementtype |
| domhandler | 6.0.1 | BSD-2-Clause | functions | https://github.com/fb55/domhandler |
| dompurify | 3.5.0 | (MPL-2.0 OR Apache-2.0) | frontend | https://github.com/cure53/DOMPurify |
| domutils | 4.1.1 | BSD-2-Clause | functions | https://github.com/fb55/domutils |
| dragula | 3.7.3 | MIT | frontend | https://github.com/bevacqua/dragula |
| dunder-proto | 1.0.1 | MIT | functions | https://github.com/es-shims/dunder-proto |
| dxf | 5.0.1 | MIT | frontend | https://github.com/skymakerolof/dxf |
| ee-first | 1.1.1 | MIT | functions | https://github.com/jonathanong/ee-first |
| electron-to-chromium | 1.5.479 | ISC | frontend | https://github.com/Kilian/electron-to-chromium |
| emoji-regex | 10.6.0 | MIT | frontend | https://github.com/mathiasbynens/emoji-regex |
| emoji-regex | 8.0.0 | MIT | functions | https://github.com/mathiasbynens/emoji-regex |
| empathic | 2.1.0 | MIT | frontend | https://github.com/lukeed/empathic |
| encodeurl | 2.0.3 | MIT | functions | https://github.com/pillarjs/encodeurl |
| end-of-stream | 1.4.4 | MIT | frontend | https://github.com/mafintosh/end-of-stream |
| entities | 8.1.0 | BSD-2-Clause | functions | https://github.com/fb55/entities |
| entities | 9.0.0 | BSD-2-Clause | frontend, functions | https://github.com/fb55/entities |
| es-define-property | 1.0.1 | MIT | functions | https://github.com/ljharb/es-define-property |
| es-errors | 1.3.0 | MIT | functions | https://github.com/ljharb/es-errors |
| es-object-atoms | 1.1.2 | MIT | functions | https://github.com/ljharb/es-object-atoms |
| es-set-tostringtag | 2.1.0 | MIT | functions | https://github.com/es-shims/es-set-tostringtag |
| escalade | 3.2.0 | MIT | frontend | https://github.com/lukeed/escalade |
| escape-html | 1.0.3 | MIT | functions | https://github.com/component/escape-html |
| escape-string-regexp | 4.0.0 | MIT | functions | https://github.com/sindresorhus/escape-string-regexp |
| etag | 1.8.1 | MIT | functions | https://github.com/jshttp/etag |
| event-target-shim | 5.0.1 | MIT | functions | https://github.com/mysticatea/event-target-shim |
| events | 3.3.0 | MIT | functions | https://github.com/Gozala/events |
| exiftool.exe | 10.53.0 | Artistic-2.0 | functions | https://github.com/Sobesednik/node-exiftool.exe |
| exiftool.pl | 10.53.0 | Artistic-2.0 | functions | https://github.com/Sobesednik/node-exiftool.pl |
| expand-template | 2.0.3 | (MIT OR WTFPL) | frontend | https://github.com/ralphtheninja/expand-template |
| express | 4.22.3 | MIT | functions | https://github.com/expressjs/express |
| fast-unique-numbers | 9.0.27 | MIT | functions | https://github.com/chrisguttandin/fast-unique-numbers |
| fdir | 6.5.0 | MIT | frontend | https://github.com/thecodrr/fdir |
| fflate | 0.8.3 | MIT | viewer3d | https://github.com/101arrowz/fflate |
| file-saver | 2.0.5 | MIT | frontend | https://github.com/eligrey/FileSaver.js |
| finalhandler | 1.3.2 | MIT | functions | https://github.com/pillarjs/finalhandler |
| find-up | 4.1.0 | MIT | functions | https://github.com/sindresorhus/find-up |
| flru | 1.0.2 | MIT | frontend | https://github.com/lukeed/flru |
| follow-redirects | 1.16.3 | MIT | functions | https://github.com/follow-redirects/follow-redirects |
| form-data | 4.0.6 | MIT | functions | https://github.com/form-data/form-data |
| forwarded | 0.2.0 | MIT | functions | https://github.com/jshttp/forwarded |
| foundation-sites | 6.6.3 | MIT | frontend | https://github.com/foundation/foundation-sites |
| fresh | 0.5.2 | MIT | functions | https://github.com/jshttp/fresh |
| fs-constants | 1.0.0 | MIT | frontend | https://github.com/mafintosh/fs-constants |
| function-bind | 1.1.2 | MIT | functions | https://github.com/Raynos/function-bind |
| gensync | 1.0.0-beta.2 | MIT | frontend | https://github.com/loganfsmyth/gensync |
| geolib | 3.3.4 | MIT | frontend, functions | https://github.com/manuelbieh/geolib |
| get-caller-file | 2.0.5 | ISC | frontend, functions | https://github.com/stefanpenner/get-caller-file |
| get-east-asian-width | 1.7.0 | MIT | frontend | https://github.com/sindresorhus/get-east-asian-width |
| get-intrinsic | 1.3.0 | MIT | functions | https://github.com/ljharb/get-intrinsic |
| get-proto | 1.0.1 | MIT | functions | https://github.com/ljharb/get-proto |
| github-from-package | 0.0.0 | MIT | frontend | https://github.com/substack/github-from-package |
| gopd | 1.2.0 | MIT | functions | https://github.com/ljharb/gopd |
| has-symbols | 1.1.0 | MIT | functions | https://github.com/inspect-js/has-symbols |
| has-tostringtag | 1.0.2 | MIT | functions | https://github.com/inspect-js/has-tostringtag |
| hasown | 2.0.4 | MIT | functions | https://github.com/inspect-js/hasOwn |
| help-me | 5.0.0 | MIT | functions | https://github.com/mcollina/help-me |
| htmlparser2 | 12.0.0 | MIT | functions | https://github.com/fb55/htmlparser2 |
| http-errors | 2.0.1 | MIT | functions | https://github.com/jshttp/http-errors |
| https-proxy-agent | 5.0.1 | MIT | functions | https://github.com/TooTallNate/node-https-proxy-agent |
| iconv-lite | 0.4.24 | MIT | functions | https://github.com/ashtuchkin/iconv-lite |
| ieee754 | 1.2.1 | BSD-3-Clause | frontend, functions | https://github.com/feross/ieee754 |
| immediate | 3.0.6 | MIT | frontend, functions | https://github.com/calvinmetcalf/immediate |
| import-meta-resolve | 4.2.0 | MIT | frontend | https://github.com/wooorm/import-meta-resolve |
| indent-string | 4.0.0 | MIT | functions | https://github.com/sindresorhus/indent-string |
| inherits | 2.0.4 | ISC | frontend, functions | https://github.com/isaacs/inherits |
| ini | 1.3.8 | ISC | frontend | https://github.com/isaacs/ini |
| ip-address | 10.7.7 | MIT | functions | https://github.com/beaugunderson/ip-address |
| ipaddr.js | 1.9.1 | MIT | functions | https://github.com/whitequark/ipaddr.js |
| is-fullwidth-code-point | 3.0.0 | MIT | functions | https://github.com/sindresorhus/is-fullwidth-code-point |
| is-plain-object | 5.1.0 | MIT | functions | https://github.com/jonschlinkert/is-plain-object |
| isarray | 1.0.0 | MIT | frontend, functions | https://github.com/juliangruber/isarray |
| jodit | 4.21.1 | MIT | frontend | https://github.com/xdan/jodit |
| jose | 4.15.9 | MIT | functions | https://github.com/panva/jose |
| js-tokens | 10.0.0 | MIT | frontend | https://github.com/lydell/js-tokens |
| jsesc | 3.1.0 | MIT | frontend | https://github.com/mathiasbynens/jsesc |
| json5 | 2.2.3 | MIT | frontend | https://github.com/json5/json5 |
| jszip | 3.10.1 | (MIT OR GPL-3.0-or-later) | frontend | https://github.com/Stuk/jszip |
| jszip | 3.10.2 | (MIT OR GPL-3.0-or-later) | functions | https://github.com/Stuk/jszip |
| konva | 7.2.5 | MIT | frontend | https://github.com/konvajs/konva |
| launder | 1.7.2 | MIT | functions | https://github.com/apostrophecms/apostrophe |
| leaflet | 1.9.4 | BSD-2-Clause | frontend | https://github.com/Leaflet/Leaflet |
| lie | 3.3.0 | MIT | frontend, functions | https://github.com/calvinmetcalf/lie |
| locate-path | 5.0.0 | MIT | functions | https://github.com/sindresorhus/locate-path |
| lodash.debounce | 4.0.8 | MIT | functions | https://github.com/lodash/lodash |
| lodash.merge | 4.6.2 | MIT | functions | https://github.com/lodash/lodash |
| lodash | 4.18.1 | MIT | frontend | https://github.com/lodash/lodash |
| lru-cache | 10.4.3 | ISC | functions | https://github.com/isaacs/node-lru-cache |
| luxon | 3.7.2 | MIT | functions | https://github.com/moment/luxon |
| material-icons | 1.13.14 | Apache-2.0 | frontend | https://github.com/marella/material-icons |
| math-intrinsics | 1.1.0 | MIT | functions | https://github.com/es-shims/math-intrinsics |
| media-typer | 0.3.0 | MIT | functions | https://github.com/jshttp/media-typer |
| merge-descriptors | 1.0.3 | MIT | functions | https://github.com/sindresorhus/merge-descriptors |
| methods | 1.1.2 | MIT | functions | https://github.com/jshttp/methods |
| mime-db | 1.52.0 | MIT | functions | https://github.com/jshttp/mime-db |
| mime-types | 2.1.35 | MIT | functions | https://github.com/jshttp/mime-types |
| mime | 1.6.0 | MIT | functions | https://github.com/broofa/node-mime |
| mimic-response | 3.1.0 | MIT | frontend | https://github.com/sindresorhus/mimic-response |
| minimist | 1.2.8 | MIT | frontend, functions | https://github.com/minimistjs/minimist |
| mkdirp-classic | 0.5.3 | MIT | frontend | https://github.com/mafintosh/mkdirp-classic |
| modern-normalize | 1.1.0 | MIT | frontend | https://github.com/sindresorhus/modern-normalize |
| moment | 2.31.0 | MIT | frontend | https://github.com/moment/moment |
| mqtt-packet | 9.0.2 | MIT | functions | https://github.com/mqttjs/mqtt-packet |
| mqtt | 5.16.1 | MIT | functions | https://github.com/mqttjs/MQTT.js |
| ms | 2.0.0 | MIT | functions | https://github.com/zeit/ms |
| ms | 2.1.3 | MIT | functions | https://github.com/vercel/ms |
| nanoid | 3.3.20 | MIT | functions | https://github.com/ai/nanoid |
| napi-build-utils | 2.0.0 | MIT | frontend | https://github.com/inspiredware/napi-build-utils |
| needle | 2.6.0 | MIT | functions | https://github.com/tomas/needle |
| negotiator | 0.6.3 | MIT | functions | https://github.com/jshttp/negotiator |
| ng2-dragula | 9.0.0 | MIT | frontend | https://github.com/valor-software/ng2-dragula |
| ng2-pdf-viewer | 10.4.0 | MIT | frontend | git+https://vadimdez@github.com/VadimDez/ng2-pdf-viewer |
| ngx-drag-to-select | 5.0.1 | MIT | frontend | https://github.com/d3lm/ngx-drag-to-select |
| ngx-infinite-scroll | 22.0.0 | MIT | frontend | https://github.com/orizens/ngx-infinite-scroll |
| ngx-skeleton-loader | 14.0.0 | MIT | frontend | https://github.com/willmendesneto/ngx-skeleton-loader |
| ngx-toastr | 20.0.5 | MIT | frontend | https://github.com/scttcper/ngx-toastr |
| node-abi | 3.101.0 | MIT | frontend | https://github.com/electron/node-abi |
| node-addon-api | 7.1.1 | MIT | frontend | https://github.com/nodejs/node-addon-api |
| node-releases | 2.0.63 | MIT | frontend | https://github.com/chicoxyzzy/node-releases |
| nodemailer | 10.6.2 | MIT-0 | functions | https://github.com/nodemailer/nodemailer |
| object-assign | 4.1.1 | MIT | functions | https://github.com/sindresorhus/object-assign |
| object-inspect | 1.14.0 | MIT | functions | https://github.com/inspect-js/object-inspect |
| obug | 2.2.1 | MIT | frontend | https://github.com/sxzz/obug |
| obug | 3.0.0 | MIT | frontend | https://github.com/sxzz/obug |
| on-finished | 2.4.2 | MIT | functions | https://github.com/jshttp/on-finished |
| once | 1.4.0 | ISC | frontend | https://github.com/isaacs/once |
| p-limit | 2.3.0 | MIT | functions | https://github.com/sindresorhus/p-limit |
| p-locate | 4.1.0 | MIT | functions | https://github.com/sindresorhus/p-locate |
| p-map | 4.0.0 | MIT | functions | https://github.com/sindresorhus/p-map |
| p-try | 2.2.0 | MIT | functions | https://github.com/sindresorhus/p-try |
| packet-reader | 1.0.0 | MIT | functions | https://github.com/brianc/node-packet-reader |
| pako | 1.0.11 | (MIT AND Zlib) | frontend, functions | https://github.com/nodeca/pako |
| parse-srcset | 1.0.2 | MIT | functions | https://github.com/albell/parse-srcset |
| parse5 | 8.1.1 | MIT | frontend | https://github.com/inikulin/parse5 |
| parseurl | 1.3.3 | MIT | functions | https://github.com/pillarjs/parseurl |
| path-exists | 4.0.0 | MIT | functions | https://github.com/sindresorhus/path-exists |
| path-to-regexp | 0.1.13 | MIT | functions | https://github.com/pillarjs/path-to-regexp |
| path2d | 0.2.2 | MIT | frontend | https://github.com/nilzona/path2d-polyfill |
| pbf | 4.0.2 | BSD-3-Clause | viewer3d | https://github.com/mapbox/pbf |
| pdfjs-dist | 4.8.69 | Apache-2.0 | frontend | https://github.com/mozilla/pdf.js |
| pg-boss | 9.0.3 | MIT | functions | https://github.com/timgit/pg-boss |
| pg-cloudflare | 1.4.1 | MIT | functions | https://github.com/brianc/node-postgres |
| pg-connection-string | 2.14.1 | MIT | functions | https://github.com/brianc/node-postgres |
| pg-int8 | 1.0.1 | ISC | functions | https://github.com/charmander/pg-int8 |
| pg-pool | 3.14.0 | MIT | functions | https://github.com/brianc/node-postgres |
| pg-protocol | 1.16.1 | MIT | functions | https://github.com/brianc/node-postgres |
| pg-types | 2.2.0 | MIT | functions | https://github.com/brianc/node-pg-types |
| pg | 8.11.3 | MIT | functions | https://github.com/brianc/node-postgres |
| pgpass | 1.0.6 | MIT | functions | https://github.com/hoegaarden/pgpass |
| picocolors | 1.1.1 | ISC | frontend, functions | https://github.com/alexeyraspopov/picocolors |
| picomatch | 4.0.7 | MIT | frontend | https://github.com/micromatch/picomatch |
| platform-dependent-modules | 0.0.14 | MIT | functions | https://github.com/alykoshin/platform-dependent-modules |
| pmtiles | 4.5.0 | BSD-3-Clause | viewer3d |  |
| pngjs | 5.0.0 | MIT | functions | https://github.com/lukeapage/pngjs |
| postcss | 8.5.32 | MIT | functions | https://github.com/postcss/postcss |
| postgres-array | 2.0.0 | MIT | functions | https://github.com/bendrucker/postgres-array |
| postgres-bytea | 1.0.1 | MIT | functions | https://github.com/bendrucker/postgres-bytea |
| postgres-date | 1.0.7 | MIT | functions | https://github.com/bendrucker/postgres-date |
| postgres-interval | 1.2.0 | MIT | functions | https://github.com/bendrucker/postgres-interval |
| prebuild-install | 7.1.3 | MIT | frontend | https://github.com/prebuild/prebuild-install |
| probe-image-size | 7.5.0 | MIT | functions | https://github.com/nodeca/probe-image-size |
| process-nextick-args | 2.0.1 | MIT | frontend, functions | https://github.com/calvinmetcalf/process-nextick-args |
| process | 0.11.10 | MIT | functions | https://github.com/shtylman/node-process |
| protocol-buffers-schema | 3.6.1 | MIT | viewer3d | https://github.com/mafintosh/protocol-buffers-schema |
| proxy-addr | 2.0.8 | MIT | functions | https://github.com/jshttp/proxy-addr |
| proxy-from-env | 2.1.0 | MIT | functions | https://github.com/Rob--W/proxy-from-env |
| pump | 3.0.0 | MIT | frontend | https://github.com/mafintosh/pump |
| pvtsutils | 1.3.6 | MIT | functions | https://github.com/PeculiarVentures/pvtsutils |
| pvutils | 1.2.0 | MIT | functions | https://github.com/PeculiarVentures/pvutils |
| qrcode | 1.5.4 | MIT | functions | https://github.com/soldair/node-qrcode |
| qs | 6.16.2 | BSD-3-Clause | functions | https://github.com/ljharb/qs |
| range-parser | 1.2.1 | MIT | functions | https://github.com/jshttp/range-parser |
| raw-body | 2.5.3 | MIT | functions | https://github.com/stream-utils/raw-body |
| rc | 1.2.8 | (BSD-2-Clause OR MIT OR Apache-2.0) | frontend | https://github.com/dominictarr/rc |
| readable-stream | 2.3.7 | MIT | frontend, functions | https://github.com/nodejs/readable-stream |
| readable-stream | 3.6.0 | MIT | functions | https://github.com/nodejs/readable-stream |
| readable-stream | 3.6.2 | MIT | frontend | https://github.com/nodejs/readable-stream |
| readable-stream | 4.8.0 | MIT | functions | https://github.com/nodejs/readable-stream |
| readdirp | 5.1.1 | MIT | frontend | https://github.com/paulmillr/readdirp |
| reflect-metadata | 0.2.2 | Apache-2.0 | frontend, functions | https://github.com/rbuckton/reflect-metadata |
| require-directory | 2.1.1 | MIT | functions | https://github.com/troygoode/node-require-directory |
| require-main-filename | 2.0.0 | ISC | functions | https://github.com/yargs/require-main-filename |
| resolve-protobuf-schema | 2.1.0 | MIT | viewer3d | https://github.com/mafintosh/resolve-protobuf-schema |
| rfdc | 1.4.1 | MIT | functions | https://github.com/davidmarkclements/rfdc |
| rxjs | 6.6.7 | Apache-2.0 | frontend | https://github.com/reactivex/rxjs |
| safe-buffer | 5.1.2 | MIT | frontend, functions | https://github.com/feross/safe-buffer |
| safe-buffer | 5.2.1 | MIT | functions | https://github.com/feross/safe-buffer |
| safer-buffer | 2.1.2 | MIT | functions | https://github.com/ChALkeR/safer-buffer |
| sanitize-html | 2.18.2 | MIT | functions | https://github.com/apostrophecms/apostrophe |
| sax | 1.2.4 | ISC | functions | https://github.com/isaacs/sax-js |
| semver | 7.8.6 | ISC | frontend | https://github.com/npm/node-semver |
| send | 0.19.2 | MIT | functions | https://github.com/pillarjs/send |
| serialize-error | 8.1.0 | MIT | functions | https://github.com/sindresorhus/serialize-error |
| serve-static | 1.16.3 | MIT | functions | https://github.com/expressjs/serve-static |
| set-blocking | 2.0.0 | ISC | functions | https://github.com/yargs/set-blocking |
| setimmediate | 1.0.5 | MIT | frontend, functions | https://github.com/YuzuJS/setImmediate |
| setprototypeof | 1.2.0 | ISC | functions | https://github.com/wesleytodd/setprototypeof |
| side-channel-list | 1.0.1 | MIT | functions | https://github.com/ljharb/side-channel-list |
| side-channel-map | 1.0.1 | MIT | functions | https://github.com/ljharb/side-channel-map |
| side-channel-weakmap | 1.0.2 | MIT | functions | https://github.com/ljharb/side-channel-weakmap |
| side-channel | 1.1.1 | MIT | functions | https://github.com/ljharb/side-channel |
| simple-concat | 1.0.1 | MIT | frontend | https://github.com/feross/simple-concat |
| simple-get | 4.0.1 | MIT | frontend | https://github.com/feross/simple-get |
| smart-buffer | 4.2.0 | MIT | functions | https://github.com/JoshGlazebrook/smart-buffer |
| socks | 2.8.11 | MIT | functions | https://github.com/JoshGlazebrook/socks |
| source-map-js | 1.2.2 | BSD-3-Clause | functions | https://github.com/7rulnik/source-map-js |
| split2 | 4.2.0 | ISC | functions | https://github.com/mcollina/split2 |
| statuses | 2.0.2 | MIT | functions | https://github.com/jshttp/statuses |
| string-width | 4.2.3 | MIT | functions | https://github.com/sindresorhus/string-width |
| string-width | 7.2.0 | MIT | frontend | https://github.com/sindresorhus/string-width |
| string-width | 8.3.0 | MIT | frontend | https://github.com/sindresorhus/string-width |
| string_decoder | 1.1.1 | MIT | frontend, functions | https://github.com/nodejs/string_decoder |
| string_decoder | 1.4.0 | MIT | functions | https://github.com/nodejs/string_decoder |
| strip-ansi | 6.0.1 | MIT | functions | https://github.com/chalk/strip-ansi |
| strip-ansi | 7.2.0 | MIT | frontend | https://github.com/chalk/strip-ansi |
| strip-json-comments | 2.0.1 | MIT | frontend | https://github.com/sindresorhus/strip-json-comments |
| tar-fs | 2.1.5 | MIT | frontend | https://github.com/mafintosh/tar-fs |
| tar-stream | 2.2.0 | MIT | frontend | https://github.com/mafintosh/tar-stream |
| three-mesh-bvh | 0.6.8 | MIT | frontend | https://github.com/gkjohnson/three-mesh-bvh |
| three | 0.155.0 | MIT | frontend | https://github.com/mrdoob/three.js |
| three | 0.186.1 | MIT | viewer3d | https://github.com/mrdoob/three.js |
| ticky | 1.0.1 | MIT | frontend | https://github.com/bevacqua/ticky |
| tinyglobby | 0.2.17 | MIT | frontend | https://github.com/SuperchupuDev/tinyglobby |
| toidentifier | 1.0.1 | MIT | functions | https://github.com/component/toidentifier |
| tslib | 1.13.0 | 0BSD | functions | https://github.com/Microsoft/tslib |
| tslib | 1.14.1 | 0BSD | frontend | https://github.com/Microsoft/tslib |
| tslib | 2.9.1 | 0BSD | frontend, functions | https://github.com/Microsoft/tslib |
| tsyringe | 4.10.0 | MIT | functions | https://github.com/Microsoft/tsyringe |
| tunnel-agent | 0.6.0 | Apache-2.0 | frontend | https://github.com/mikeal/tunnel-agent |
| type-fest | 0.20.2 | (MIT OR CC0-1.0) | functions | https://github.com/sindresorhus/type-fest |
| type-is | 1.6.18 | MIT | functions | https://github.com/jshttp/type-is |
| typedarray | 0.0.6 | MIT | functions | https://github.com/substack/typedarray |
| typescript | 6.0.3 | Apache-2.0 | frontend | https://github.com/microsoft/TypeScript |
| undici-types | 5.26.5 | MIT | functions | https://github.com/nodejs/undici |
| unpipe | 1.0.0 | MIT | functions | https://github.com/stream-utils/unpipe |
| update-browserslist-db | 1.3.4 | MIT | frontend | https://github.com/browserslist/update-db |
| util-deprecate | 1.0.2 | MIT | frontend, functions | https://github.com/TooTallNate/util-deprecate |
| utils-merge | 1.0.1 | MIT | functions | https://github.com/jaredhanson/utils-merge |
| uuid | 11.1.1 | MIT | frontend, functions | https://github.com/uuidjs/uuid |
| vary | 1.1.2 | MIT | functions | https://github.com/jshttp/vary |
| vecks | 3.9.2 | MIT | frontend | https://github.com/bjnortier/vecks |
| verkit | 0.5.0 | MIT | frontend | https://github.com/sxzz/verkit |
| which-module | 2.0.1 | ISC | functions | https://github.com/nexdrew/which-module |
| worker-factory | 7.0.51 | MIT | functions | https://github.com/chrisguttandin/worker-factory |
| worker-timers-broker | 8.0.19 | MIT | functions | https://github.com/chrisguttandin/worker-timers-broker |
| worker-timers-worker | 9.0.16 | MIT | functions | https://github.com/chrisguttandin/worker-timers-worker |
| worker-timers | 8.0.36 | MIT | functions | https://github.com/chrisguttandin/worker-timers |
| wrap-ansi | 6.2.0 | MIT | functions | https://github.com/chalk/wrap-ansi |
| wrap-ansi | 9.0.2 | MIT | frontend | https://github.com/chalk/wrap-ansi |
| wrappy | 1.0.2 | ISC | frontend | https://github.com/npm/wrappy |
| ws | 8.23.1 | MIT | functions | https://github.com/websockets/ws |
| xlsx | 0.20.3 | Apache-2.0 | frontend | https://git.sheetjs.com/SheetJS/sheetjs |
| xtend | 4.0.2 | MIT | functions | https://github.com/Raynos/xtend |
| y18n | 4.0.3 | ISC | functions | https://github.com/yargs/y18n |
| y18n | 5.0.8 | ISC | frontend | https://github.com/yargs/y18n |
| yargs-parser | 18.1.3 | ISC | functions | https://github.com/yargs/yargs-parser |
| yargs-parser | 22.0.0 | ISC | frontend | https://github.com/yargs/yargs-parser |
| yargs | 15.4.1 | MIT | functions | https://github.com/yargs/yargs |
| yargs | 18.1.0 | MIT | frontend | https://github.com/yargs/yargs |
| zod | 4.6.6 | MIT | frontend | https://github.com/colinhacks/zod |
| zone.js | 0.15.1 | MIT | frontend | https://github.com/angular/angular |

## Python packages (452)

By licence: MIT License 75, Apache-2.0 (from licence text) 54, MIT (from licence text) 50, BSD License 49, Apache Software License 43, BSD-3-Clause (from licence text) 26, Other/Proprietary License 25, MIT 19, Apache-2.0 19, NVIDIA CUDA EULA (redistributable) 10, BSD-2-Clause (from licence text) 9, BSD-3-Clause 9, Mozilla Public License 2.0 (MPL 2.0) 5, ISC License (ISCL) 4, GNU Library or Lesser General Public License (LGPL) 4, NVIDIA Software License (redistributable) 3, Apache-2.0 OR BSD-2-Clause 3, BSD 3, Apache-2.0 OR BSD-3-Clause 3, Python Software Foundation License 3, Apache Software License; MIT License 3, Apache 2.0 2, Apache Software License; BSD License 2, NVIDIA Proprietary Software 2, GNU Lesser General Public License v2 or later (LGPLv2+) 2, ISC (from licence text) 2, 3-Clause BSD License 2, MPL-2.0 (from licence text) 1, MPL-2.0 AND MIT 1, Apache 2.0 License 1, PSF-2.0 1, BSD-3-Clause, Apache-2.0, dependency licenses 1, CC0-1.0 OR Apache-2.0 1, UNKNOWN — review: NVIDIA cuTile Python (in the vLLM image); check its licence 1, The Unlicense (Unlicense) 1, Apache Software License; MIT License; Mozilla Public License 2.0 (MPL 2.0) 1, ISC 1, BSD-2-Clause 1, GNU Lesser General Public License v2 (LGPLv2) 1, GNU GPL 1, BSD-derived (http://www.repoze.org/LICENSE.txt) 1, GNU Lesser General Public License v3 or later (LGPLv3+) 1, GNU Lesser General Public License v3 (LGPLv3) 1, GPL (from licence text) 1, GNU General Public License (GPL) 1, GNU General Public License v3 or later (GPLv3+) 1, GPL-2.0-or-later OR LGPL-2.1-or-later OR MPL-1.1 1, European Union Public Licence 1.2 (EUPL 1.2) 1.

| Package | Version | Licence | In services | Source |
|---|---|---|---|---|
| accelerate | 1.15.0 | Apache Software License | llm | https://github.com/huggingface/accelerate |
| affine | 3.0.0 | BSD License | photogrammetry | https://github.com/rasterio/affine |
| agent-detector | 2.0.0 | MIT License | llm | https://github.com/patrick91/agent-detector |
| aiofile | 3.12.3 | Apache Software License | llm | https://github.com/mosquito/aiofile |
| aiofiles | 25.1.0 | Apache Software License | llm | https://github.com/Tinche/aiofiles |
| aiohappyeyeballs | 2.7.1 | Python Software Foundation License | llm | https://github.com/aio-libs/aiohappyeyeballs |
| aiohttp | 3.14.5 | Apache-2.0 (from licence text) | llm | https://github.com/aio-libs/aiohttp |
| aiosignal | 1.4.0 | Apache Software License | llm | https://github.com/aio-libs/aiosignal |
| annotated-doc | 0.0.5 | MIT (from licence text) | llm | https://github.com/fastapi/annotated-doc |
| annotated-doc | 0.0.7 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/fastapi/annotated-doc |
| annotated-types | 0.8.0 | MIT License | ai-detector, ai-trainer, llm | https://github.com/annotated-types/annotated-types |
| anthropic | 2.3.0 | Apache Software License | llm | https://github.com/anthropics/anthropic-sdk-python |
| anyio | 4.15.1 | MIT (from licence text) | llm | https://anyio.readthedocs.io/en/stable/versionhistory.html |
| anyio | 4.16.0 | MIT (from licence text) | ai-detector, ai-trainer | https://anyio.readthedocs.io/en/stable/versionhistory.html |
| apache-tvm-ffi | 0.1.11 | Apache Software License | llm | https://github.com/apache/tvm-ffi |
| astor | 0.8.1 | BSD License | llm | https://github.com/berkerpeksag/astor |
| asttokens | 3.0.2 | Apache 2.0 | ai-detector, ai-trainer | https://github.com/gristlabs/asttokens |
| attrs | 26.1.0 | MIT (from licence text) | llm, photogrammetry | https://www.attrs.org/en/stable/changelog.html |
| awscrt | 0.38.0 | Apache-2.0 | llm | UNKNOWN |
| azure-core | 1.41.0 | MIT (from licence text) | llm | https://github.com/Azure/azure-sdk-for-python/tree/main/sdk/core/azure-core |
| azure-identity | 1.27.0 | MIT (from licence text) | llm | https://github.com/Azure/azure-sdk-for-python |
| azure-storage-blob | 12.31.1 | MIT License | llm | https://github.com/Azure/azure-sdk-for-python/tree/main/sdk/storage/azure-storage-blob |
| beautifulsoup4 | 4.13.4 | MIT License | photogrammetry | https://www.crummy.com/software/BeautifulSoup/bs4/ |
| blake3 | 1.0.11 | CC0-1.0 OR Apache-2.0 | llm | https://github.com/oconnor663/blake3-py |
| blinker | 1.7.0 | MIT License | llm | https://blinker.readthedocs.io |
| blinker | 1.9.0 | MIT License | ai-detector, ai-trainer, documents, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets-eco/blinker/ |
| boto3 | 1.35.57 | Apache Software License | documents, model-tiler, plant-layout, thermal-process | https://github.com/boto/boto3 |
| boto3 | 1.43.123 | Apache-2.0 | llm | https://github.com/boto/boto3 |
| botocore | 1.35.99 | Apache Software License | documents, model-tiler, plant-layout, thermal-process | https://github.com/boto/botocore |
| botocore | 1.43.123 | Apache-2.0 | llm | https://github.com/boto/botocore |
| brotli | 1.2.1 | MIT | reports | https://github.com/google/brotli |
| build | 1.6.1 | MIT (from licence text) | ai-detector, ai-trainer | https://build.pypa.io |
| cachetools | 7.2.8 | MIT (from licence text) | llm | https://github.com/tkem/cachetools/ |
| caio | 0.12.10 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| cbor2 | 6.1.5 | MIT (from licence text) | llm | https://cbor2.readthedocs.io/en/latest/versionhistory.html |
| certifi | 2023.11.17 | Mozilla Public License 2.0 (MPL 2.0) | photogrammetry | https://github.com/certifi/python-certifi |
| certifi | 2026.10.23 | Mozilla Public License 2.0 (MPL 2.0) | llm | https://github.com/certifi/python-certifi |
| certifi | 2026.11.20 | Mozilla Public License 2.0 (MPL 2.0) | model-tiler, plant-layout, thermal-process | https://github.com/certifi/python-certifi |
| certifi | 2026.7.22 | Mozilla Public License 2.0 (MPL 2.0) | ai-detector, ai-trainer, photogrammetry | https://github.com/certifi/python-certifi |
| cffi | 2.1.1 | MIT (from licence text) | documents, llm, reports | https://cffi.readthedocs.io/en/latest/whatsnew.html |
| chardet | 5.2.0 | GNU Lesser General Public License v2 or later (LGPLv2+) | photogrammetry | https://github.com/chardet/chardet |
| charset-normalizer | 3.5.0 | MIT | photogrammetry | https://github.com/jawah/charset_normalizer/blob/master/CHANGELOG.md |
| charset-normalizer | 3.5.1 | MIT | ai-detector, ai-trainer | https://github.com/jawah/charset_normalizer/blob/master/CHANGELOG.md |
| charset-normalizer | 3.5.2 | MIT | llm | https://github.com/jawah/charset_normalizer/blob/master/CHANGELOG.md |
| charset-normalizer | 3.5.3 | MIT | documents, model-tiler, thermal-process | https://github.com/jawah/charset_normalizer/blob/master/CHANGELOG.md |
| click-plugins | 1.1.1.2 | BSD License | photogrammetry | https://github.com/click-contrib/click-plugins |
| click | 8.4.2 | BSD-3-Clause (from licence text) | photogrammetry | https://github.com/pallets/click/ |
| click | 8.5.0 | BSD-3-Clause (from licence text) | llm | https://github.com/pallets/click/ |
| click | 8.5.1 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer, documents, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets/click/ |
| cligj | 0.7.2 | BSD | photogrammetry | https://github.com/mapbox/cligj |
| cloudpickle | 3.1.2 | BSD License | llm | https://github.com/cloudpipe/cloudpickle |
| cmake | 4.4.3 | Apache Software License; BSD License | ai-detector, ai-trainer | https://cmake.org |
| codem | 0.26.1 | Apache Software License | photogrammetry | https://github.com/NCALM-UH/CODEM |
| coloredlogs | 15.0.1 | MIT License | photogrammetry | https://coloredlogs.readthedocs.io |
| compressed-tensors | 0.17.0 | Apache 2.0 | llm | https://github.com/vllm-project/compressed-tensors |
| contourpy | 1.3.3 | BSD License | photogrammetry | https://github.com/contourpy/contourpy |
| cryptography | 41.0.7 | Apache-2.0 OR BSD-3-Clause | llm | https://github.com/pyca/cryptography |
| cryptography | 50.0.2 | Apache-2.0 OR BSD-3-Clause | llm | https://github.com/pyca/cryptography |
| cryptography | 51.0.1 | Apache-2.0 OR BSD-3-Clause | documents | https://github.com/pyca/cryptography |
| cssselect2 | 0.10.1 | BSD License | reports | https://doc.courtbouillon.org/cssselect2/ |
| cuda-bindings | 12.9.7 | NVIDIA Software License (redistributable) | ai-detector, ai-trainer | https://github.com/NVIDIA/cuda-python |
| cuda-bindings | 13.4.4 | NVIDIA Software License (redistributable) | llm | https://github.com/NVIDIA/cuda-python |
| cuda-core | 1.2.2 | Apache-2.0 (from licence text) | llm | https://nvidia.github.io/cuda-python/ |
| cuda-pathfinder | 1.6.0 | Apache-2.0 (from licence text) | ai-detector, ai-trainer | https://github.com/NVIDIA/cuda-python |
| cuda-pathfinder | 1.8.5 | Apache-2.0 (from licence text) | llm | https://github.com/NVIDIA/cuda-python |
| cuda-python | 13.4.4 | Apache-2.0 (from licence text) | llm | https://nvidia.github.io/cuda-python/ |
| cuda-tile | 1.7.0 | UNKNOWN — review: NVIDIA cuTile Python (in the vLLM image); check its licence | llm | https://github.com/nvidia/cutile-python |
| cuda-toolkit | 12.6.3 | NVIDIA CUDA EULA (redistributable) | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-toolkit |
| cuda-toolkit | 13.0.3.0 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-toolkit |
| cufile-python | 0.2.0 | MIT | llm | https://github.com/yanok/cufile-python |
| cupy-cuda13x | 14.2.0 | Apache-2.0 (from licence text) | llm | https://cupy.dev/ |
| cycler | 0.12.1 | BSD License | photogrammetry | https://matplotlib.org/cycler/ |
| dataclasses-json | 0.6.7 | MIT License | photogrammetry | https://github.com/lidatong/dataclasses-json |
| dbus-python | 1.3.2 | MIT License | llm, photogrammetry | http://www.freedesktop.org/wiki/Software/DBusBindings/#python |
| deep_ep | 2.0.0+local | MIT (from licence text) | llm | UNKNOWN |
| defusedxml | 0.7.1 | Python Software Foundation License | photogrammetry | https://github.com/tiran/defusedxml |
| Deprecated | 1.3.1 | MIT License | photogrammetry | https://github.com/laurent-laporte-pro/deprecated |
| depyf | 0.20.0 | MIT | llm | https://github.com/thuml/depyf |
| detect-installer | 0.2.1 | ISC (from licence text) | llm | UNKNOWN |
| dill | 0.4.1 | BSD License | llm | https://github.com/uqfoundation/dill |
| distro | 1.9.0 | Apache Software License | llm | https://github.com/python-distro/distro |
| dnspython | 2.8.0 | ISC License (ISCL) | ai-detector, ai-trainer | https://www.dnspython.org |
| dnspython | 2.9.1 | ISC (from licence text) | llm | https://www.dnspython.org |
| docstring_parser | 0.18.0 | MIT License | llm | https://github.com/rr-/docstring_parser |
| edt | 3.0.0 | GNU Lesser General Public License v3 or later (LGPLv3+) | photogrammetry | https://github.com/seung-lab/euclidean-distance-transform-3d/ |
| einops | 0.8.2 | MIT License | llm | https://github.com/arogozhnikov/einops |
| email-validator | 2.3.0 | The Unlicense (Unlicense) | llm | https://github.com/JoshData/python-email-validator |
| executing | 2.2.1 | MIT License | ai-detector, ai-trainer | https://github.com/alexmojaki/executing |
| ExifRead | 3.5.1 | BSD-3-Clause | photogrammetry | https://github.com/ianare/exif-py |
| expecttest | 0.3.0 | MIT License | ai-detector, ai-trainer | https://github.com/ezyang/expecttest |
| ezdxf | 1.3.4 | MIT License | plant-layout | https://github.com/mozman/ezdxf |
| fastapi-cli | 0.0.32 | MIT (from licence text) | llm | https://github.com/fastapi/fastapi-cli |
| fastapi-cloud-cli | 0.26.0 | MIT License | llm | https://github.com/fastapilabs/fastapi-cloud-cli |
| fastapi | 0.136.3 | MIT (from licence text) | llm | https://github.com/fastapi/fastapi |
| fastar | 0.12.0 | MIT License | llm | https://github.com/DoctorJohn/fastar |
| fastsafetensors | 0.5.0 | Apache-2.0 | llm | https://github.com/foundation-model-stack/fastsafetensors |
| filelock | 4.0.6 | MIT License | ai-detector, ai-trainer | https://github.com/tox-dev/py-filelock |
| filelock | 4.2.6 | MIT (from licence text) | llm | https://github.com/tox-dev/filelock |
| fiona | 1.10.1 | BSD License | photogrammetry | https://github.com/Toblerity/Fiona |
| flashinfer-cubin | 0.7.2.post1 | Apache Software License | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache-sm100a | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache-sm103a | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache-sm120f | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache-sm80 | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache-sm89 | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache-sm90a | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-jit-cache | 0.7.2.post1+cu130 | Apache-2.0 | llm | https://github.com/flashinfer-ai/flashinfer |
| flashinfer-python | 0.7.2.post1 | Apache-2.0 (from licence text) | llm | https://github.com/flashinfer-ai/flashinfer |
| flask-cors | 6.0.5 | MIT | model-tiler | https://corydolphin.github.io/flask-cors/ |
| Flask | 3.1.3 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer, documents, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets/flask/ |
| flatbuffers | 25.12.19 | Apache Software License | photogrammetry | https://google.github.io/flatbuffers/ |
| flyr | 3.3.1 | European Union Public Licence 1.2 (EUPL 1.2) | thermal-process | https://bitbucket.org/nimmerwoner/flyr/ |
| fonttools | 4.63.0 | MIT | photogrammetry | http://github.com/fonttools/fonttools |
| fonttools | 4.69.1 | MIT | plant-layout, reports | http://github.com/fonttools/fonttools |
| fpdf2 | 2.8.3 | GNU Lesser General Public License v3 (LGPLv3) | photogrammetry | https://py-pdf.github.io/fpdf2/ |
| frozenlist | 1.8.0 | Apache-2.0 | llm | https://github.com/aio-libs/frozenlist |
| fsspec | 2026.9.0 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer, llm | https://github.com/fsspec/filesystem_spec |
| GDAL | 3.11.1 | MIT License | photogrammetry | http://www.gdal.org |
| gguf | 0.19.0 | MIT License | llm | https://ggml.ai |
| google-api-core | 2.34.0 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-api-core |
| google-auth | 2.62.0 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-auth |
| google-cloud-bigtable | 2.50.2 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-cloud-bigtable |
| google-cloud-core | 2.8.0 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-cloud-core |
| google-cloud-monitoring | 2.32.0 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-cloud-monitoring |
| google-cloud-storage | 3.17.1 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-cloud-storage |
| google-crc32c | 1.9.0 | Apache-2.0 | llm | https://github.com/googleapis/python-crc32c |
| google-resumable-media | 2.11.0 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/google-resumable-media |
| googleapis-common-protos | 1.76.0 | Apache-2.0 (from licence text) | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/googleapis-common-protos |
| grpc-google-iam-v1 | 0.14.6 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python |
| grpcio-observability | 1.78.0 | Apache-2.0 (from licence text) | llm | https://grpc.io |
| grpcio-status | 1.78.0 | Apache-2.0 (from licence text) | llm | https://grpc.io |
| grpcio | 1.78.0 | Apache-2.0 (from licence text) | llm | https://grpc.io |
| gunicorn | 22.0.0 | MIT License | documents, plant-layout | https://gunicorn.org |
| gunicorn | 23.0.0 | MIT License | ai-detector, ai-trainer, model-tiler, reports, thermal-process | https://gunicorn.org |
| h11 | 0.16.0 | MIT License | ai-detector, ai-trainer, llm | https://github.com/python-hyper/h11 |
| hf-xet | 1.8.0 | Apache Software License | ai-detector, ai-trainer, llm | https://github.com/huggingface/xet-core |
| httpcore2 | 2.16.0 | BSD License | llm | https://github.com/pydantic/httpx2 |
| httpcore2 | 2.18.0 | BSD License | ai-detector, ai-trainer | https://github.com/pydantic/httpx2 |
| httpcore | 1.0.9 | BSD License | llm | https://www.encode.io/httpcore/ |
| httplib2 | 0.20.4 | MIT License | llm | https://github.com/httplib2/httplib2 |
| httptools | 0.9.0 | MIT (from licence text) | llm | https://github.com/MagicStack/httptools |
| httpx2 | 2.16.0 | BSD License | llm | https://github.com/pydantic/httpx2 |
| httpx2 | 2.18.0 | BSD License | ai-detector, ai-trainer | https://github.com/pydantic/httpx2 |
| httpx | 0.28.1 | BSD License | llm | https://github.com/encode/httpx |
| huggingface_hub | 2.3.0 | Apache Software License | ai-detector, ai-trainer | https://github.com/huggingface/huggingface_hub |
| huggingface_hub | 2.4.0 | Apache Software License | llm | https://github.com/huggingface/huggingface_hub |
| humanfriendly | 10.0 | MIT License | photogrammetry | https://humanfriendly.readthedocs.io |
| humanize | 4.16.0 | MIT (from licence text) | llm | https://github.com/python-humanize/humanize |
| humming-kernels | 0.1.19 | Apache-2.0 (from licence text) | llm | https://github.com/vllm-project/humming |
| hypothesis | 6.168.3 | MPL-2.0 (from licence text) | ai-detector, ai-trainer | https://hypothesis.works |
| idna | 3.18 | BSD-3-Clause (from licence text) | photogrammetry | https://github.com/kjd/idna |
| idna | 3.20 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer, llm | https://github.com/kjd/idna |
| idna | 3.21 | BSD-3-Clause (from licence text) | model-tiler, thermal-process | https://github.com/kjd/idna |
| idna | 3.6 | BSD License | photogrammetry | https://github.com/kjd/idna |
| ijson | 3.6.0 | BSD-2-Clause (from licence text) | llm | https://github.com/ICRAR/ijson |
| ImageIO | 2.37.4 | BSD-2-Clause (from licence text) | photogrammetry | https://github.com/imageio/imageio |
| importlib_metadata | 8.7.1 | Apache-2.0 (from licence text) | llm | https://github.com/python/importlib_metadata |
| importlib_metadata | 9.0.1 | Apache-2.0 (from licence text) | ai-detector, ai-trainer | https://github.com/python/importlib_metadata |
| iniconfig | 2.3.1 | MIT (from licence text) | llm | https://github.com/pytest-dev/iniconfig |
| instanttensor | 0.2.2 | Apache-2.0 | llm | UNKNOWN |
| interegular | 0.3.3 | MIT License | llm | https://github.com/MegaIng/regex_intersections |
| ipython | 9.17.1 | BSD-3-Clause | ai-detector, ai-trainer | https://ipython.org |
| ipython_pygments_lexers | 1.1.1 | BSD License | ai-detector, ai-trainer | https://github.com/ipython/ipython-pygments-lexers |
| isodate | 0.7.2 | BSD License | llm | https://github.com/gweis/isodate/ |
| itsdangerous | 2.2.0 | BSD License | ai-detector, ai-trainer, documents, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets/itsdangerous/ |
| jedi | 0.20.0 | MIT License | ai-detector, ai-trainer | https://github.com/davidhalter/jedi |
| Jinja2 | 3.1.6 | BSD License | ai-detector, ai-trainer, documents, llm, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets/jinja/ |
| jiter | 0.18.0 | MIT (from licence text) | llm | https://github.com/pydantic/jiter/ |
| jmespath | 1.1.0 | MIT License | documents, llm, model-tiler, plant-layout, thermal-process | https://github.com/jmespath/jmespath.py |
| joblib | 1.5.3 | BSD-3-Clause (from licence text) | photogrammetry | https://joblib.readthedocs.io |
| jsonschema-specifications | 2025.9.1 | MIT (from licence text) | llm | https://github.com/python-jsonschema/jsonschema-specifications |
| jsonschema | 4.26.0 | MIT (from licence text) | llm | https://github.com/python-jsonschema/jsonschema |
| kiwisolver | 1.5.0 | BSD License | photogrammetry | https://github.com/nucleic/kiwi |
| lark | 1.2.2 | MIT License | llm | https://github.com/lark-parser/lark |
| launchpadlib | 1.11.0 | GNU Library or Lesser General Public License (LGPL) | llm | https://help.launchpad.net/API/launchpadlib |
| lazr.restfulclient | 0.14.6 | GNU Library or Lesser General Public License (LGPL) | llm | https://launchpad.net/lazr.restfulclient |
| lazr.uri | 1.0.6 | GNU Library or Lesser General Public License (LGPL) | llm | https://launchpad.net/lazr.uri |
| lazy-loader | 0.5 | BSD-3-Clause (from licence text) | photogrammetry | https://github.com/scientific-python/lazy-loader |
| lintrunner | 0.13.1 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/suo/lintrunner |
| llguidance | 1.7.6 | MIT (from licence text) | llm | https://github.com/microsoft/llguidance |
| llvmlite | 0.47.0 | BSD-2-Clause (from licence text) | llm | http://llvmlite.readthedocs.io |
| lm-format-enforcer | 0.11.3 | MIT License | llm | https://github.com/noamgat/lm-format-enforcer |
| lmcache | 0.5.6 | Apache-2.0 (from licence text) | llm | https://docs.lmcache.ai |
| loguru | 0.7.3 | MIT License | llm | https://github.com/Delgan/loguru |
| lxml | 6.2.1 | BSD-3-Clause | documents | https://lxml.de/ |
| markdown-it-py | 4.2.0 | MIT License | llm | https://github.com/executablebooks/markdown-it-py |
| markdown-it-py | 4.3.0 | MIT License | ai-detector, ai-trainer | https://github.com/executablebooks/markdown-it-py |
| MarkupSafe | 3.0.3 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer | https://github.com/pallets/markupsafe/ |
| MarkupSafe | 3.0.4 | BSD-3-Clause (from licence text) | documents, llm, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets/markupsafe/ |
| marshmallow | 3.26.2 | MIT License | photogrammetry | https://github.com/marshmallow-code/marshmallow |
| matplotlib-inline | 0.2.2 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer | https://github.com/ipython/matplotlib-inline |
| matplotlib | 3.10.3 | Python Software Foundation License | photogrammetry | https://matplotlib.org |
| mcp-types | 2.3.0 | MIT License | llm | https://modelcontextprotocol.io |
| mcp | 2.3.0 | MIT License | llm | https://modelcontextprotocol.io |
| mdurl | 0.1.2 | MIT License | ai-detector, ai-trainer, llm | https://github.com/executablebooks/mdurl |
| mistral_common | 1.13.0 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| ml_dtypes | 0.6.0 | Apache-2.0 (from licence text) | llm | https://github.com/jax-ml/ml_dtypes |
| model-hosting-container-standards | 0.1.16 | Apache Software License | llm | UNKNOWN |
| modelscope | 1.37.1 | Apache-2.0 (from licence text) | llm | https://github.com/modelscope/modelscope |
| mooncake-transfer-engine-cuda13 | 0.3.13.post1 | Apache Software License | llm | https://github.com/kvcache-ai/Mooncake |
| mpmath | 1.3.0 | BSD License | ai-detector, ai-trainer, llm, photogrammetry | http://mpmath.org/ |
| msal-extensions | 1.3.1 | MIT License | llm | https://github.com/AzureAD/microsoft-authentication-extensions-for-python/releases |
| msal | 1.39.0 | MIT License | llm | https://github.com/AzureAD/microsoft-authentication-library-for-python |
| msgpack | 1.2.4 | Apache-2.0 (from licence text) | llm | https://msgpack.org/ |
| msgspec | 0.22.0 | BSD-3-Clause (from licence text) | llm | https://msgspec.dev |
| multidict | 7.2.1 | Apache-2.0 (from licence text) | llm | https://github.com/aio-libs/multidict |
| mypy_extensions | 1.1.0 | MIT (from licence text) | photogrammetry | https://github.com/python/mypy_extensions |
| nccl-extensions | 0.1.0 | Apache-2.0 (from licence text) | llm | https://github.com/NVIDIA/nccl-extensions |
| nccl4py | 0.6.0 | Apache-2.0 (from licence text) | llm | https://developer.nvidia.com/nccl |
| networkx | 3.6.1 | BSD-3-Clause (from licence text) | photogrammetry | https://networkx.org/ |
| networkx | 3.7 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer, llm | https://networkx.org/ |
| ninja | 1.13.2 | Apache-2.0 (from licence text) | ai-detector, ai-trainer, llm | http://ninja-build.org/ |
| nixl-cu12 | 1.5.0 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| nixl-cu13 | 1.5.0 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| nixl | 1.5.0 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| nptyping | 0.3.1 | MIT License | thermal-process | UNKNOWN |
| numba | 0.65.0 | BSD License | llm | https://numba.pydata.org |
| numpy | 2.1.3 | BSD License | documents, model-tiler, plant-layout | https://numpy.org |
| numpy | 2.2.6 | BSD License | llm, thermal-process | https://numpy.org |
| numpy | 2.3.2 | BSD License | photogrammetry | https://numpy.org |
| numpy | 2.5.4 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer | https://numpy.org |
| nvidia-cublas-cu12 | 12.6.4.1 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cublas | 13.1.1.3 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-cccl | 13.3.4.3.1 | Apache-2.0 (from licence text) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-crt | 13.4.92 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-cupti-cu12 | 12.6.80 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-cupti | 13.0.85 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-nvcc | 13.4.92 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-nvrtc-cu12 | 12.6.85 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-nvrtc | 13.0.88 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-runtime-cu12 | 12.6.77 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cuda-runtime | 13.0.96 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cudnn-cu12 | 9.10.2.21 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cudnn-cu13 | 9.24.0.43 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cudnn-frontend | 1.32.1 | Apache Software License; MIT License | llm | https://github.com/NVIDIA/cudnn-frontend |
| nvidia-cufft-cu12 | 11.3.0.4 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cufft | 12.0.0.61 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cufile-cu12 | 1.11.1.6 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cufile | 1.15.1.6 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-curand-cu12 | 10.3.7.77 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-curand | 10.4.0.35 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cusolver-cu12 | 11.7.1.2 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cusolver | 12.0.4.66 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cusparse-cu12 | 12.5.4.2 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-cusparse | 12.6.3.3 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-cusparselt-cu12 | 0.7.1 | NVIDIA Proprietary Software | ai-detector, ai-trainer | https://developer.nvidia.com/cusparselt |
| nvidia-cusparselt-cu13 | 0.8.1 | NVIDIA Proprietary Software | llm | https://developer.nvidia.com/cusparselt |
| nvidia-cutlass-dsl-libs-base | 4.8.0 | Other/Proprietary License | llm | https://github.com/NVIDIA/cutlass |
| nvidia-cutlass-dsl-libs-core | 4.8.0 | Other/Proprietary License | llm | https://github.com/NVIDIA/cutlass |
| nvidia-cutlass-dsl-libs-cu12 | 4.8.0 | Other/Proprietary License | llm | https://github.com/NVIDIA/cutlass |
| nvidia-cutlass-dsl-libs-cu13 | 4.8.0 | Other/Proprietary License | llm | https://github.com/NVIDIA/cutlass |
| nvidia-cutlass-dsl | 4.8.0 | Other/Proprietary License | llm | https://github.com/NVIDIA/cutlass |
| nvidia-ml-py | 13.615.71 | BSD License | llm | https://forums.developer.nvidia.com |
| nvidia-nccl-cu12 | 2.29.3 | BSD-3-Clause | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-nccl-cu13 | 2.31.2 | BSD-3-Clause | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-nvjitlink-cu12 | 12.9.86 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-nvjitlink | 13.4.92 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-nvshmem-cu12 | 3.4.5 | NVIDIA Software License (redistributable) | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-nvshmem-cu13 | 3.4.5 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-nvtx-cu12 | 12.6.77 | Other/Proprietary License | ai-detector, ai-trainer | https://developer.nvidia.com/cuda-zone |
| nvidia-nvtx | 13.0.85 | Other/Proprietary License | llm | https://developer.nvidia.com/cuda-zone |
| nvidia-nvvm | 13.4.92 | NVIDIA CUDA EULA (redistributable) | llm | https://developer.nvidia.com/cuda-zone |
| nvtx | 0.2.15 | Apache-2.0 (from licence text) | llm | https://github.com/NVIDIA/NVTX |
| oauthlib | 3.2.2 | BSD License | llm | https://github.com/oauthlib/oauthlib |
| onnxruntime | 1.22.1 | MIT License | photogrammetry | https://onnxruntime.ai |
| openai | 3.42.0 | Apache Software License | llm | https://github.com/openai/openai-python |
| opencv-python-headless | 4.14.0.94 | Apache Software License | ai-detector | https://github.com/opencv/opencv-python |
| opencv-python-headless | 5.0.0.93 | Apache Software License | llm | https://github.com/opencv/opencv-python |
| opencv-python-headless | 5.1.0.95 | Apache Software License | thermal-process | https://github.com/opencv/opencv-python |
| opentelemetry-api | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/opentelemetry-api |
| opentelemetry-exporter-http-transport | 0.66b2 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-http-transport |
| opentelemetry-exporter-otlp-common | 0.66b2 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-otlp-common |
| opentelemetry-exporter-otlp-proto-common | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-otlp-proto-common |
| opentelemetry-exporter-otlp-proto-grpc | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-otlp-proto-grpc |
| opentelemetry-exporter-otlp-proto-http | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-otlp-proto-http |
| opentelemetry-exporter-otlp | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-otlp |
| opentelemetry-exporter-prometheus | 0.61b0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/exporter/opentelemetry-exporter-prometheus |
| opentelemetry-proto | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/opentelemetry-proto |
| opentelemetry-sdk | 1.40.0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/opentelemetry-sdk |
| opentelemetry-semantic-conventions-ai | 0.5.1 | Apache-2.0 | llm | UNKNOWN |
| opentelemetry-semantic-conventions | 0.61b0 | Apache-2.0 (from licence text) | llm | https://github.com/open-telemetry/opentelemetry-python/tree/main/opentelemetry-semantic-conventions |
| optree | 0.20.0 | Apache-2.0 (from licence text) | ai-detector, ai-trainer | https://github.com/metaopt/optree |
| orjson | 3.13.0 | Apache Software License; MIT License; Mozilla Public License 2.0 (MPL 2.0) | llm | https://github.com/ijl/orjson |
| oss-harmony | 0.0.12 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| outlines_core | 0.2.14 | Apache-2.0 | llm | https://github.com/dottxt-ai/outlines-core |
| packaging | 25.0 | Apache-2.0 OR BSD-2-Clause | photogrammetry | https://github.com/pypa/packaging |
| packaging | 26.3 | Apache-2.0 OR BSD-2-Clause | ai-detector, ai-trainer, llm | https://github.com/pypa/packaging |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause | documents, model-tiler, plant-layout, reports, thermal-process | https://github.com/pypa/packaging |
| parso | 0.8.7 | MIT License | ai-detector, ai-trainer | https://github.com/davidhalter/parso |
| partial-json-parser | 0.2.1.1.post7 | MIT | llm | https://promplate.dev/partial-json-parser |
| pathspec | 1.1.1 | Mozilla Public License 2.0 (MPL 2.0) | ai-detector, ai-trainer | UNKNOWN |
| pdfminer.six | 20231228 | MIT License | documents | https://github.com/pdfminer/pdfminer.six |
| pdfplumber | 0.11.4 | MIT License | documents | https://github.com/jsvine/pdfplumber |
| pexpect | 4.9.0 | ISC License (ISCL) | ai-detector, ai-trainer | https://pexpect.readthedocs.io/ |
| piexif | 1.1.3 | MIT License | photogrammetry | https://github.com/hMatoba/Piexif |
| pillow-jxl-plugin | 1.3.4 | GPL (from licence text) | photogrammetry | https://github.com/Isotr0py/pillow-jpegxl-plugin |
| pillow | 11.3.0 | MIT (from licence text) | photogrammetry | https://python-pillow.github.io |
| pillow | 13.0.0 | MIT (from licence text) | ai-detector, ai-trainer, documents, llm, reports, thermal-process | https://python-pillow.org |
| pluggy | 1.7.0 | MIT License | llm | https://github.com/pytest-dev/pluggy |
| prometheus-fastapi-instrumentator | 8.1.0 | ISC | llm | https://github.com/trallnag/prometheus-fastapi-instrumentator |
| prometheus_client | 0.24.1 | Apache-2.0 (from licence text) | llm | https://github.com/prometheus/client_python |
| prompt_toolkit | 3.0.53 | BSD License | ai-detector, ai-trainer | https://github.com/prompt-toolkit/python-prompt-toolkit |
| propcache | 0.5.4 | Apache-2.0 | llm | https://github.com/aio-libs/propcache |
| proto-plus | 1.29.0 | Apache Software License | llm | https://github.com/googleapis/google-cloud-python/tree/main/packages/proto-plus |
| protobuf | 6.33.6 | 3-Clause BSD License | llm | https://developers.google.com/protocol-buffers/ |
| protobuf | 7.35.1 | 3-Clause BSD License | photogrammetry | https://developers.google.com/protocol-buffers/ |
| psutil | 7.2.2 | BSD-3-Clause | ai-detector, ai-trainer, llm | https://github.com/giampaolo/psutil |
| ptyprocess | 0.7.0 | ISC License (ISCL) | ai-detector, ai-trainer | https://github.com/pexpect/ptyprocess |
| pure_eval | 0.2.4 | MIT License | ai-detector, ai-trainer | http://github.com/alexmojaki/pure_eval |
| py-cpuinfo | 9.0.0 | MIT License | llm | https://github.com/workhorsy/py-cpuinfo |
| pyasn1 | 0.6.5 | BSD-2-Clause | llm | https://github.com/pyasn1/pyasn1 |
| pyasn1_modules | 0.4.2 | BSD License | llm | https://github.com/pyasn1/pyasn1-modules |
| pybase64 | 1.5.1 | BSD-2-Clause (from licence text) | llm | https://github.com/mayeut/pybase64 |
| pycountry | 26.2.16 | GNU Lesser General Public License v2 (LGPLv2) | llm | https://github.com/pycountry/pycountry |
| pycparser | 3.12 | BSD-3-Clause (from licence text) | documents, llm, reports | https://github.com/eliben/pycparser |
| pydantic-extra-types | 2.11.1 | MIT License | llm | https://github.com/pydantic/pydantic-extra-types |
| pydantic-settings | 2.16.2 | MIT License | llm | https://github.com/pydantic/pydantic-settings |
| pydantic | 2.14.2 | MIT (from licence text) | llm | https://github.com/pydantic/pydantic |
| pydantic | 2.14.4 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/pydantic/pydantic |
| pydantic_core | 2.50.2 | MIT (from licence text) | llm | https://github.com/pydantic/pydantic |
| pydantic_core | 2.50.5 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/pydantic/pydantic |
| pydyf | 0.11.0 | BSD License | reports | https://www.courtbouillon.org/pydyf |
| pygltflib | 1.16.5 | MIT License | photogrammetry | https://gitlab.com/dodgyville/pygltflib |
| Pygments | 2.21.0 | BSD-2-Clause (from licence text) | ai-detector, ai-trainer, llm | https://pygments.org |
| PyGObject | 3.48.2 | GNU Lesser General Public License v2 or later (LGPLv2+) | llm, photogrammetry | https://gnome.pages.gitlab.gnome.org/pygobject |
| PyJWT | 2.15.1 | MIT (from licence text) | llm | https://github.com/jpadilla/pyjwt |
| PyJWT | 2.7.0 | MIT License | llm | https://github.com/jpadilla/pyjwt |
| pynvvideocodec | 2.0.4 | MIT License | llm | https://catalog.ngc.nvidia.com/orgs/nvidia/resources/pynvvideocodec |
| pyodm | 1.5.12 | BSD License | photogrammetry | https://github.com/OpenDroneMap/PyODM |
| pyparsing | 3.1.1 | MIT License | llm | https://github.com/pyparsing/pyparsing/ |
| pyparsing | 3.3.2 | MIT (from licence text) | photogrammetry | https://github.com/pyparsing/pyparsing/ |
| pyparsing | 3.3.3 | MIT (from licence text) | plant-layout | https://github.com/pyparsing/pyparsing/ |
| pypdfium2 | 5.15.2 | BSD-3-Clause, Apache-2.0, dependency licenses | documents | https://github.com/pypdfium2-team/pypdfium2 |
| pyphen | 0.19.0 | GPL-2.0-or-later OR LGPL-2.1-or-later OR MPL-1.1 | reports | https://www.courtbouillon.org/pyphen |
| pyproj | 3.7.1 | MIT License | photogrammetry, plant-layout | https://github.com/pyproj4/pyproj |
| pyproj | 3.7.2 | MIT (from licence text) | thermal-process | https://github.com/pyproj4/pyproj |
| pyproject_hooks | 1.3.3 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/pypa/pyproject-hooks |
| pyshp | 2.3.1 | MIT | plant-layout | https://github.com/GeospatialPython/pyshp |
| pysolar | 0.13 | GNU General Public License (GPL) | photogrammetry | http://pysolar.org |
| pytest | 9.2.0 | MIT (from licence text) | llm | https://docs.pytest.org/en/latest/ |
| python-apt | 2.7.7+ubuntu5.3 | GNU GPL | llm | UNKNOWN |
| python-dateutil | 2.9.0.post0 | Apache Software License; BSD License | documents, llm, model-tiler, photogrammetry, plant-layout, thermal-process | https://github.com/dateutil/dateutil |
| python-docx | 1.1.2 | MIT License | documents | https://github.com/python-openxml/python-docx |
| python-dotenv | 1.2.4 | BSD-3-Clause | llm | https://github.com/theskumar/python-dotenv |
| python-etcd | 0.4.5 | MIT License | ai-detector, ai-trainer | http://github.com/jplana/python-etcd |
| python-json-logger | 4.2.0 | BSD-2-Clause (from licence text) | llm | https://nhairs.github.io/python-json-logger |
| python-multipart | 0.0.33 | Apache Software License | llm | https://github.com/Kludex/python-multipart |
| PyYAML | 6.0.2 | MIT License | photogrammetry | https://pyyaml.org/ |
| PyYAML | 6.0.3 | MIT License | ai-detector, ai-trainer, llm, photogrammetry | https://pyyaml.org/ |
| pyzmq | 27.2.0 | BSD-3-Clause (from licence text) | llm | https://pyzmq.readthedocs.org |
| quack-kernels | 0.6.5 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| rasterio | 1.4.3 | BSD License | photogrammetry | https://github.com/rasterio/rasterio |
| rawpy | 0.25.0 | MIT License | photogrammetry | https://github.com/letmaik/rawpy |
| redis | 8.1.0 | MIT License | llm | https://github.com/redis/redis-py |
| referencing | 0.37.0 | MIT (from licence text) | llm | https://github.com/python-jsonschema/referencing |
| regex | 2026.12.2 | Apache-2.0 (from licence text) | ai-detector, ai-trainer | https://github.com/mrabarnett/mrab-regex |
| regex | 2026.9.29 | Apache-2.0 (from licence text) | llm | https://github.com/mrabarnett/mrab-regex |
| requests-toolbelt | 1.0.0 | Apache Software License | photogrammetry | https://toolbelt.readthedocs.io/ |
| requests | 2.31.0 | Apache Software License | photogrammetry | https://requests.readthedocs.io |
| requests | 2.34.2 | Apache Software License | ai-detector, ai-trainer, llm, model-tiler, photogrammetry, thermal-process | https://github.com/psf/requests |
| rich-toolkit | 0.20.6 | MIT License | llm | UNKNOWN |
| rich | 15.0.0 | MIT License | ai-detector, ai-trainer, llm | https://github.com/Textualize/rich |
| rignore | 0.8.1 | MIT | llm | UNKNOWN |
| rpds-py | 2026.9.1 | MIT (from licence text) | llm | https://github.com/crate-py/rpds |
| runai-model-streamer-azure | 0.17.1 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| runai-model-streamer-gcs | 0.17.1 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| runai-model-streamer-s3 | 0.17.1 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| runai-model-streamer | 0.17.1 | Apache-2.0 (from licence text) | llm | UNKNOWN |
| s3transfer | 0.10.4 | Apache Software License | documents, model-tiler, plant-layout, thermal-process | https://github.com/boto/s3transfer |
| s3transfer | 0.19.3 | Apache Software License | llm | https://github.com/boto/s3transfer |
| safetensors | 0.8.0 | Apache Software License | ai-detector, ai-trainer, llm | https://github.com/huggingface/safetensors |
| scikit-image | 0.25.2 | BSD License | photogrammetry | https://scikit-image.org |
| scikit-learn | 1.7.1 | BSD-3-Clause (from licence text) | photogrammetry | https://scikit-learn.org |
| scikit_build_core | 1.1.0 | Apache-2.0 (from licence text) | ai-detector, ai-trainer | https://github.com/scikit-build/scikit-build-core |
| scipy | 1.14.1 | BSD License | model-tiler | https://scipy.org/ |
| scipy | 1.16.1 | BSD License | photogrammetry | https://scipy.org/ |
| scipy | 1.18.1 | BSD License | ai-detector, ai-trainer | https://scipy.org/ |
| sentencepiece | 0.2.2 | Apache-2.0 | llm | https://github.com/google/sentencepiece |
| sentry-sdk | 2.73.0 | MIT (from licence text) | llm | https://github.com/getsentry/sentry-python |
| setproctitle | 1.3.8 | BSD-3-Clause | llm | https://github.com/dvarrazzo/py-setproctitle |
| setuptools-scm | 10.3.4 | MIT | llm | https://github.com/pypa/setuptools-scm/ |
| shapely | 2.1.1 | BSD License | photogrammetry | https://github.com/shapely/shapely |
| shellingham | 1.5.4 | ISC License (ISCL) | ai-detector, ai-trainer, llm | https://github.com/sarugaku/shellingham |
| shyaml | 0.6.2 | BSD License | photogrammetry | http://github.com/0k/shyaml |
| six | 1.16.0 | MIT License | llm | https://github.com/benjaminp/six |
| six | 1.17.0 | MIT License | ai-detector, ai-trainer, documents, llm, model-tiler, photogrammetry, plant-layout, thermal-process | https://github.com/benjaminp/six |
| sniffio | 1.3.1 | Apache Software License; MIT License | llm | https://github.com/python-trio/sniffio |
| sortedcontainers | 2.4.0 | Apache Software License | ai-detector, ai-trainer, llm | http://www.grantjenks.com/docs/sortedcontainers/ |
| soupsieve | 2.9.2 | MIT License | photogrammetry | https://github.com/facelessuser/soupsieve |
| spin | 0.18 | BSD License | ai-detector, ai-trainer | https://github.com/scientific-python/spin |
| sse-starlette | 3.6.0 | BSD-3-Clause (from licence text) | llm | https://github.com/sysid/sse-starlette |
| stack-data | 0.6.3 | MIT License | ai-detector, ai-trainer | http://github.com/alexmojaki/stack_data |
| starlette | 1.10.0 | BSD-3-Clause (from licence text) | llm | https://github.com/Kludex/starlette |
| supervisor | 4.3.0 | BSD-derived (http://www.repoze.org/LICENSE.txt) | llm | http://supervisord.org/ |
| sympy | 1.14.0 | BSD License | ai-detector, ai-trainer, llm, photogrammetry | https://sympy.org |
| tabulate | 0.10.0 | MIT (from licence text) | llm | https://github.com/astanin/python-tabulate |
| threadpoolctl | 3.6.0 | BSD License | photogrammetry | https://github.com/joblib/threadpoolctl |
| tifffile | 2026.7.31 | BSD-3-Clause | photogrammetry | https://www.cgohlke.com |
| tiktoken | 0.14.0 | MIT | llm | https://github.com/openai/tiktoken |
| tilelang | 0.1.12 | MIT (from licence text) | llm | UNKNOWN |
| timm | 1.0.30 | Apache Software License | llm | https://github.com/huggingface/pytorch-image-models |
| tinycss2 | 1.5.1 | BSD License | reports | https://www.courtbouillon.org/tinycss2 |
| tinyhtml5 | 2.1.0 | MIT License | reports | https://github.com/CourtBouillon/tinyhtml5 |
| tokenizers | 0.23.3 | Apache Software License | ai-detector, ai-trainer, llm | https://github.com/huggingface/tokenizers |
| tokenspeed-mla | 2.0.3 | MIT | llm | https://github.com/lightseekorg/tokenspeed |
| tokenspeed-triton | 3.9.10.post20261028 | MIT | llm | https://github.com/triton-lang/triton/ |
| torch | 2.14.0+cu130 | BSD-2-Clause (from licence text) | llm | https://pytorch.org |
| torch | 2.14.1+cu126 | BSD-2-Clause (from licence text) | ai-detector, ai-trainer | https://pytorch.org |
| torch_c_dlpack_ext | 0.1.5 | Apache Software License | llm | UNKNOWN |
| torchaudio | 2.11.0+cu126 | BSD License | ai-detector, ai-trainer | https://github.com/pytorch/audio |
| torchaudio | 2.11.0+cu130 | BSD License | llm | https://github.com/pytorch/audio |
| torchcodec | 0.17.0+cu130 | BSD-3-Clause (from licence text) | llm | UNKNOWN |
| torchelastic | 0.2.2 | BSD License | ai-detector, ai-trainer | https://github.com/pytorch/elastic |
| torchvision | 0.29.0+cu130 | BSD | llm | https://github.com/pytorch/vision |
| torchvision | 0.29.1+cu126 | BSD | ai-detector, ai-trainer | https://github.com/pytorch/vision |
| tqdm | 4.70.1 | MPL-2.0 AND MIT | ai-detector, ai-trainer, llm | https://tqdm.github.io |
| traitlets | 5.16.1 | BSD License | ai-detector, ai-trainer | https://github.com/ipython/traitlets |
| transformers | 5.20.2 | Apache 2.0 License | ai-detector, ai-trainer, llm | https://github.com/huggingface/transformers |
| trimesh | 4.7.1 | MIT License | photogrammetry | https://github.com/mikedh/trimesh |
| triton | 3.8.0 | MIT | ai-detector, ai-trainer, llm | https://github.com/triton-lang/triton/ |
| truststore | 0.10.5 | MIT (from licence text) | ai-detector, ai-trainer, llm | https://github.com/sethmlarson/truststore |
| typer | 0.27.3 | MIT (from licence text) | llm | https://github.com/fastapi/typer |
| typer | 0.29.3 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/fastapi/typer |
| typing-inspect | 0.9.0 | MIT License | photogrammetry | https://github.com/ilevkivskyi/typing_inspect |
| typing-inspection | 0.4.4 | MIT (from licence text) | llm | https://github.com/pydantic/typing-inspection |
| typing-inspection | 0.4.5 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/pydantic/typing-inspection |
| typing_extensions | 4.16.0 | PSF-2.0 | ai-detector, ai-trainer, documents, llm, photogrammetry, plant-layout | https://github.com/python/typing_extensions |
| typish | 1.9.3 | MIT License | thermal-process | https://github.com/ramonhagenaars/typish |
| urllib3 | 2.0.7 | MIT License | photogrammetry | https://github.com/urllib3/urllib3/blob/main/CHANGES.rst |
| urllib3 | 2.7.0 | MIT (from licence text) | photogrammetry | https://github.com/urllib3/urllib3/blob/main/CHANGES.rst |
| urllib3 | 2.8.0 | MIT (from licence text) | ai-detector, ai-trainer, documents, llm, model-tiler, plant-layout, thermal-process | https://github.com/urllib3/urllib3/blob/main/CHANGES.rst |
| uv | 0.12.20 | Apache-2.0 (from licence text) | ai-detector, ai-trainer | https://pypi.org/project/uv/ |
| uv | 0.13.6 | Apache-2.0 (from licence text) | llm | https://pypi.org/project/uv/ |
| uvicorn | 0.54.0 | BSD-3-Clause (from licence text) | llm | https://uvicorn.dev/ |
| uvloop | 0.23.0 | Apache Software License; MIT License | llm | UNKNOWN |
| vcs-versioning | 2.6.0 | MIT | llm | https://github.com/pypa/setuptools-scm |
| vllm | 0.33.0 | Apache-2.0 (from licence text) | llm | https://github.com/vllm-project/vllm |
| vmem | 1.0.2 | GNU General Public License v3 or later (GPLv3+) | photogrammetry | https://github.com/pierotofy/vmem |
| wadllib | 1.3.6 | GNU Library or Lesser General Public License (LGPL) | llm | https://launchpad.net/wadllib |
| watchfiles | 1.3.0 | MIT License | llm | https://github.com/samuelcolvin/watchfiles |
| weasyprint | 70.0 | BSD License | reports | https://weasyprint.org/ |
| webencodings | 0.6.1 | BSD License | reports | https://github.com/CourtBouillon/webencodings |
| websockets | 17.4 | BSD-3-Clause (from licence text) | llm | https://github.com/python-websockets/websockets |
| Werkzeug | 3.1.9 | BSD-3-Clause (from licence text) | ai-detector, ai-trainer, documents, model-tiler, plant-layout, reports, thermal-process | https://github.com/pallets/werkzeug/ |
| wrapt | 2.3.0 | BSD-2-Clause (from licence text) | photogrammetry | https://github.com/GrahamDumpleton/wrapt |
| xgrammar | 0.2.8 | Apache Software License | llm | https://xgrammar.mlc.ai/ |
| xmltodict | 0.14.2 | MIT License | photogrammetry | https://github.com/martinblech/xmltodict |
| yarl | 1.25.1 | Apache-2.0 | llm | https://github.com/aio-libs/yarl |
| z3-solver | 4.15.4.0 | MIT License | llm | https://github.com/Z3Prover/z3 |
| zipp | 4.1.0 | MIT (from licence text) | ai-detector, ai-trainer | https://github.com/jaraco/zipp |
| zipp | 4.1.2 | MIT (from licence text) | llm | https://github.com/jaraco/zipp |
| zopfli | 0.4.3 | Apache Software License | reports | https://github.com/fonttools/py-zopfli |
