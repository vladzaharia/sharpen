FROM node:24-bookworm-slim AS browser
WORKDIR /app
RUN npm install --no-fund --no-audit --no-save --ignore-scripts playwright-core@1.65.2

FROM python:3.13-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HONE_BROWSER_PATH=/usr/bin/chromium HONE_YOLOX_PATH=/opt/hone/yolox.onnx
WORKDIR /app/video
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates ffmpeg libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
COPY video/vision/requirements.txt /app/video/vision/requirements.txt
RUN pip install --no-cache-dir --only-binary=:all: -r vision/requirements.txt
# OpenCV Zoo YOLOX, with the exact Git LFS digest and the upstream license.
RUN mkdir -p /opt/hone \
  && curl --fail --location --proto '=https' --retry 2 -o /opt/hone/yolox.onnx https://media.githubusercontent.com/media/opencv/opencv_zoo/0b263e423d012606b83d1f81238d11c177da2b9c/models/object_detection_yolox/object_detection_yolox_2022nov.onnx \
  && echo 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063  /opt/hone/yolox.onnx' | sha256sum -c - \
  && curl --fail --location --proto '=https' --retry 2 -o /opt/hone/LICENSE https://raw.githubusercontent.com/opencv/opencv_zoo/0b263e423d012606b83d1f81238d11c177da2b9c/models/object_detection_yolox/LICENSE
COPY --from=browser /usr/local/bin/node /usr/local/bin/node
COPY --from=browser /app/node_modules /app/node_modules
COPY src/team/coaching/topics.json /app/src/team/coaching/topics.json
COPY video/livebarn livebarn
COPY video/vision vision
COPY video/reviewer reviewer
COPY video/processor processor
RUN useradd --system --create-home hone
USER hone
EXPOSE 8080
CMD ["python3", "-m", "processor"]
