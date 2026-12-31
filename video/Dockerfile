# Both bases are pinned by digest; Dependabot moves the pins.
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS browser
WORKDIR /app
COPY video/browser/package.json video/browser/package-lock.json ./
RUN npm ci --no-fund --no-audit --ignore-scripts

FROM python:3.15-slim-trixie@sha256:0f67aa500f18586fe4e9bb124c4431661e28e5254fddab76027fc8b8fc751b8a
# ONNX Runtime reads ORT_DISABLE_TELEMETRY as it loads, so it is set for every program here.
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 ORT_DISABLE_TELEMETRY=1 HONE_BROWSER_PATH=/usr/bin/chromium HONE_YOLOX_PATH=/opt/hone/yolox.onnx
WORKDIR /app/video
# Debian packages are left unversioned so that each build takes the current security fixes.
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends chromium chromium-sandbox ca-certificates ffmpeg libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
COPY video/vision/requirements.txt /app/video/vision/requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: --require-hashes -r vision/requirements.txt
# OpenCV Zoo YOLOX, with the exact Git LFS digest and the upstream license.
# The download host drops requests now and then: curl waits 1, 2, 4 seconds and on.
RUN mkdir -p /opt/hone \
  && curl --fail --location --proto '=https' --retry 8 --retry-all-errors --connect-timeout 30 --max-time 60 --retry-max-time 120 -o /opt/hone/yolox.onnx https://media.githubusercontent.com/media/opencv/opencv_zoo/0b263e423d012606b83d1f81238d11c177da2b9c/models/object_detection_yolox/object_detection_yolox_2022nov.onnx \
  && echo 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063  /opt/hone/yolox.onnx' | sha256sum -c - \
  && curl --fail --location --proto '=https' --retry 8 --retry-all-errors --connect-timeout 30 --max-time 60 --retry-max-time 120 -o /opt/hone/LICENSE https://raw.githubusercontent.com/opencv/opencv_zoo/0b263e423d012606b83d1f81238d11c177da2b9c/models/object_detection_yolox/LICENSE
COPY --from=browser /usr/local/bin/node /usr/local/bin/node
COPY --from=browser /app/node_modules /app/node_modules
COPY src/team/coaching/topics.json /app/src/team/coaching/topics.json
COPY video/livebarn livebarn
COPY video/vision vision
COPY video/reviewer reviewer
COPY video/processor processor
COPY video/weights.json weights.json
COPY video/record-versions.json record-versions.json
# The kept log holds fixed words and numbers only: no warning or OpenCV text. After the build steps.
ENV OPENCV_LOG_LEVEL=SILENT PYTHONWARNINGS=ignore
RUN useradd --system --create-home hone
# A program its own user cannot read is closed from its first moment: no other process of that user reads
# its environment or memory. `private` closes this one too late for the helpers, and Python's own never call it.
RUN chmod 0711 "$(readlink -f /usr/local/bin/python3)"
USER hone
EXPOSE 8080
CMD ["python3", "-m", "processor"]
